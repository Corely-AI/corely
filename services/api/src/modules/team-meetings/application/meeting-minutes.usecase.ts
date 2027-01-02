import { randomUUID } from "node:crypto";
import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  NOTIFICATION_EVENTS,
  SendMeetingMinutesSchema,
  type MeetingMinutesNotReachedReason,
  type MeetingMinutesOverview,
  type NotificationIntentPayload,
  type TeamMeeting,
  type TeamMeetingPerson,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  OUTBOX_PORT,
  type AuditPort,
  type ClockPort,
  type OutboxPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { StaffOperationsLookup } from "../../people/public";
import { canEditMeeting, canReadMeeting, canSendMinutes, recordMinutes } from "../domain/meeting";
import {
  TEAM_MEETINGS_REPOSITORY,
  type TeamMeetingsRepositoryPort,
} from "./ports/team-meetings-repository.port";
import {
  TeamMeetingsAccessService,
  type TeamMeetingsAuthorization,
} from "./team-meetings-access.service";
import { TeamMeetingsCommandRunner, staleVersion } from "./team-meetings-command-runner";

export const TEAM_MEETING_MINUTES_NOTIFICATION = "team-meetings.minutes";

interface Audience {
  recipients: Array<{ person: TeamMeetingPerson; accountId: string }>;
  notReached: Array<{ person: TeamMeetingPerson; reason: MeetingMinutesNotReachedReason }>;
}

/**
 * Minutes of a closed meeting. A person writes or edits the text, sees it, and sends it. The
 * request carries no recipients: they are the participants of that meeting, resolved here.
 */
@Injectable()
export class MeetingMinutesUseCase {
  constructor(
    @Inject(TEAM_MEETINGS_REPOSITORY) private readonly repo: TeamMeetingsRepositoryPort,
    private readonly access: TeamMeetingsAccessService,
    private readonly runner: TeamMeetingsCommandRunner,
    private readonly staff: StaffOperationsLookup,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async overview(meetingId: string, ctx: UseCaseContext): Promise<MeetingMinutesOverview> {
    const auth = await this.access.authorize(ctx);
    return this.view(auth, await this.readable(auth, meetingId));
  }

  send(meetingId: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const input = SendMeetingMinutesSchema.parse(body);
    return this.runner.execute<MeetingMinutesOverview>({
      ctx,
      idempotencyKey: key,
      fingerprint: ["minutes.send", meetingId, input],
      // A retry sends nothing again: it reads what was recorded.
      replay: async (auth, reference, tx) =>
        this.view(auth, await this.readable(auth, reference.id, tx), tx),
      run: async (auth, tx) => {
        const meeting = await this.readable(auth, meetingId, tx);
        if (meeting.version !== input.expectedVersion) {
          // The text was written against another state of the record.
          throw staleVersion();
        }
        const { recipients } = await this.audience(auth, meeting, tx);
        const now = this.clock.now().toISOString();
        const minutesId = randomUUID();
        // The domain rule refuses an open meeting, a non-organizer and an empty audience.
        const next = recordMinutes(
          meeting,
          {
            text: input.text,
            recipientStaffIds: recipients.map((recipient) => recipient.person.staffId),
          },
          auth.actor,
          { id: minutesId, now }
        );
        await this.repo.saveMeeting(auth.scope, next, tx);
        await this.audit.log(
          {
            tenantId: auth.scope.tenantId,
            userId: auth.actor.userId,
            action: "team-meetings.minutes.sent",
            entityType: "TeamMeeting",
            entityId: meeting.id,
            // The text stays with the meeting; the audit entry records that it was sent.
            metadata: {
              workspaceId: auth.scope.workspaceId,
              version: next.version,
              minutesId,
              recipients: recipients.length,
            },
          },
          tx
        );
        await this.outbox.enqueue(
          {
            eventType: NOTIFICATION_EVENTS.INTENT,
            tenantId: auth.scope.tenantId,
            correlationId: ctx.correlationId,
            payload: {
              tenantId: auth.scope.tenantId,
              workspaceId: auth.scope.workspaceId,
              recipientUserIds: recipients.map((recipient) => recipient.accountId),
              type: TEAM_MEETING_MINUTES_NOTIFICATION,
              severity: "info",
              // The notice says only that minutes exist. Their text is read on the meeting,
              // where the reader is checked again.
              title: "Meeting minutes are ready",
              body: meeting.title,
              resource: {
                module: "team-meetings",
                entityType: "meeting",
                entityId: meeting.id,
                url: `/team-meetings/${meeting.id}`,
              },
              dedupeKey: `${TEAM_MEETING_MINUTES_NOTIFICATION}:${meeting.id}:${minutesId}`,
              createdAt: now,
            } satisfies NotificationIntentPayload,
          },
          tx
        );
        return {
          result: await this.view(auth, next, tx),
          reference: { kind: "meeting", id: meeting.id },
        };
      },
    });
  }

  /**
   * The participants who can be notified now. The sender is left out. A participant needs an
   * active staff profile with a linked account that may still use meeting notes here.
   */
  private async audience(
    auth: TeamMeetingsAuthorization,
    meeting: TeamMeeting,
    tx?: TransactionContext
  ): Promise<Audience> {
    const directory = new Map(
      (await this.staff.list(auth.scope, tx)).map((profile) => [profile.id, profile])
    );
    const audience: Audience = { recipients: [], notReached: [] };
    for (const staffId of meeting.participantStaffIds) {
      if (staffId === auth.actor.staffId) {
        continue;
      }
      const profile = directory.get(staffId);
      const person = {
        staffId,
        displayName: profile?.displayName ?? "",
        archived: !profile || Boolean(profile.archivedAt),
      };
      const accountId = person.archived
        ? null
        : await this.staff.accountOf(auth.scope, staffId, tx);
      if (person.archived) {
        audience.notReached.push({ person, reason: "archived" });
      } else if (!accountId) {
        audience.notReached.push({ person, reason: "no-account" });
      } else if (!(await this.mayReadMeetings(auth, accountId, tx))) {
        audience.notReached.push({ person, reason: "no-access" });
      } else {
        audience.recipients.push({ person, accountId });
      }
    }
    return audience;
  }

  private async mayReadMeetings(
    auth: TeamMeetingsAuthorization,
    accountId: string,
    tx?: TransactionContext
  ): Promise<boolean> {
    try {
      await this.access.authorize({ ...auth.scope, userId: accountId }, tx);
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException || error instanceof NotFoundException) {
        return false;
      }
      throw error;
    }
  }

  private async readable(
    auth: TeamMeetingsAuthorization,
    id: string,
    tx?: TransactionContext
  ): Promise<TeamMeeting> {
    const meeting = await this.repo.getMeeting(auth.scope, id, tx);
    if (
      !meeting ||
      meeting.workspaceId !== auth.scope.workspaceId ||
      !canReadMeeting(meeting, auth.actor)
    ) {
      throw new NotFoundException({
        message: "Meeting not found",
        code: "TeamMeetings:MEETING_NOT_FOUND",
      });
    }
    return meeting;
  }

  private async view(
    auth: TeamMeetingsAuthorization,
    meeting: TeamMeeting,
    tx?: TransactionContext
  ): Promise<MeetingMinutesOverview> {
    const directory = new Map(
      (await this.staff.list(auth.scope, tx)).map((profile) => [profile.id, profile])
    );
    const person = (staffId: string): TeamMeetingPerson => {
      const profile = directory.get(staffId);
      return {
        staffId,
        displayName: profile?.displayName ?? "",
        archived: !profile || Boolean(profile.archivedAt),
      };
    };
    // Who has an account and who may use meeting notes is for the person who sends, not for
    // every participant.
    const audience: Audience = canEditMeeting(meeting, auth.actor)
      ? await this.audience(auth, meeting, tx)
      : { recipients: [], notReached: [] };
    return {
      meetingVersion: meeting.version,
      recipients: audience.recipients.map((recipient) => recipient.person),
      notReached: audience.notReached,
      sent: meeting.minutes.map((minutes) => ({
        id: minutes.id,
        text: minutes.text,
        sentAt: minutes.sentAt,
        sentBy: minutes.sentByStaffId ? person(minutes.sentByStaffId) : null,
        recipients: minutes.recipientStaffIds.map(person),
      })),
      access: { canSend: canSendMinutes(meeting, auth.actor) },
    };
  }
}
