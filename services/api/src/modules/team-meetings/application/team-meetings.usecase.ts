import { randomUUID } from "node:crypto";
import { Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import {
  AddAgendaItemSchema,
  AgendaItemVersionSchema,
  CloseTeamMeetingSchema,
  CorrectDecisionSchema,
  CopyTeamMeetingSchema,
  CreateTeamMeetingSchema,
  ListTeamMeetingsQuerySchema,
  RecordDecisionSchema,
  ReorderAgendaSchema,
  TEAM_MEETINGS_LIMITS,
  UpdateAgendaItemSchema,
  UpdateDecisionSchema,
  UpdateTeamMeetingSchema,
  type AgendaLink,
  type TeamMeeting,
  type TeamMeetingDetail,
  type TeamMeetingList,
  type TeamMeetingPerson,
  type TeamMeetingStaffOptions,
  type TeamMeetingSummary,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  type AuditPort,
  type ClockPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { StaffOperationsLookup, type OperationalStaff } from "../../people/public";
import {
  acceptAgendaItem,
  addAgendaItem,
  canEditAgendaItem,
  canEditDecision,
  canEditMeeting,
  canReadMeeting,
  closeMeeting,
  copyMeeting,
  correctDecision,
  createMeeting,
  hasEnded,
  recordDecision,
  removeAgendaItem,
  reorderAgenda,
  updateAgendaItem,
  updateDecision,
  updateMeeting,
  type MeetingActor,
} from "../domain/meeting";
import { TeamMeetingsRuleViolation } from "../domain/team-meetings-rule-violation";
import { AGENDA_LINKS, type AgendaLinksPort } from "./ports/agenda-links.port";
import {
  TEAM_MEETINGS_REPOSITORY,
  type TeamMeetingOverview,
  type TeamMeetingsRepositoryPort,
  type TeamMeetingsResultReference,
  type TeamMeetingsScope,
} from "./ports/team-meetings-repository.port";
import {
  TeamMeetingsAccessService,
  type TeamMeetingsAuthorization,
} from "./team-meetings-access.service";
import { TeamMeetingsCommandRunner, staleVersion } from "./team-meetings-command-runner";

type StaffDirectory = Map<string, OperationalStaff>;
type AuditAction =
  | "meeting.created"
  | "meeting.updated"
  | "meeting.copied"
  | "agenda.item-added"
  | "agenda.item-proposed"
  | "agenda.item-updated"
  | "agenda.item-accepted"
  | "agenda.item-removed"
  | "agenda.reordered"
  | "decision.recorded"
  | "decision.updated"
  | "decision.corrected"
  | "meeting.closed";

/**
 * Internal meeting records: details, participants and an ordered agenda. Reads are limited to
 * participants and meeting managers; every change is versioned, audited and replay-safe.
 */
@Injectable()
export class TeamMeetingsUseCase {
  private readonly logger = new Logger(TeamMeetingsUseCase.name);

  constructor(
    @Inject(TEAM_MEETINGS_REPOSITORY) private readonly repo: TeamMeetingsRepositoryPort,
    private readonly access: TeamMeetingsAccessService,
    private readonly runner: TeamMeetingsCommandRunner,
    private readonly staff: StaffOperationsLookup,
    @Inject(AGENDA_LINKS) private readonly links: AgendaLinksPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async list(query: unknown, ctx: UseCaseContext): Promise<TeamMeetingList> {
    const { q, when, page, pageSize } = ListTeamMeetingsQuerySchema.parse(query);
    const { scope, actor } = await this.access.authorize(ctx);
    const now = this.clock.now();
    const needle = q.toLocaleLowerCase();
    const readable = (await this.repo.listOverviews(scope)).filter((meeting) =>
      canReadMeeting(meeting, actor)
    );
    const readableIds = new Set(readable.map((meeting) => meeting.id));
    const visible = readable
      .filter((meeting) => when === "all" || hasEnded(meeting, now) === (when === "past"))
      .filter((meeting) => !needle || meeting.title.toLocaleLowerCase().includes(needle))
      .sort((left, right) => {
        const order =
          left.startsAt.localeCompare(right.startsAt) || left.id.localeCompare(right.id);
        return when === "upcoming" ? order : -order;
      });
    const directory = await this.directory(scope);
    return {
      items: visible
        .slice((page - 1) * pageSize, page * pageSize)
        .map((meeting) => summaryOf(meeting, directory, readableIds)),
      total: visible.length,
      page,
      pageSize,
      access: { canManage: actor.canManage, canCreate: actor.canManage || actor.staffId !== null },
      viewerStaffId: actor.staffId,
    };
  }

  /** Active staff of the workspace, for choosing an organizer, participants and item owners. */
  async staffOptions(ctx: UseCaseContext): Promise<TeamMeetingStaffOptions> {
    const { scope } = await this.access.authorize(ctx);
    return {
      items: (await this.staff.list(scope))
        .filter((profile) => !profile.archivedAt)
        .map(({ id, displayName }) => ({ id, displayName }))
        .sort(
          (left, right) =>
            left.displayName.localeCompare(right.displayName) || left.id.localeCompare(right.id)
        ),
    };
  }

  async detail(id: string, ctx: UseCaseContext): Promise<TeamMeetingDetail> {
    const auth = await this.access.authorize(ctx);
    return this.view(auth, await this.readable(auth, id), ctx);
  }

  create(body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const input = CreateTeamMeetingSchema.parse(body);
    return this.command(["meeting.create", input], key, ctx, async (auth, tx) => {
      if (
        (await this.repo.countMeetings(auth.scope, tx)) >= TEAM_MEETINGS_LIMITS.meetingsPerWorkspace
      ) {
        throw new TeamMeetingsRuleViolation(
          "MEETING_LIMIT_EXCEEDED",
          `A workspace keeps at most ${TEAM_MEETINGS_LIMITS.meetingsPerWorkspace} meetings`
        );
      }
      requireProfile(auth.actor);
      const meeting = createMeeting(input, auth.actor, {
        id: randomUUID(),
        workspaceId: auth.scope.workspaceId,
        now: this.clock.now().toISOString(),
      });
      await this.requireActiveStaff(auth.scope, meeting.participantStaffIds, tx);
      return this.save(auth, meeting, "meeting.created", tx);
    });
  }

  update(id: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const { expectedVersion, ...input } = UpdateTeamMeetingSchema.parse(body);
    return this.command(
      ["meeting.update", id, input, expectedVersion],
      key,
      ctx,
      async (auth, tx) => {
        const previous = await this.current(auth, id, expectedVersion, tx);
        const next = updateMeeting(previous, input, auth.actor, this.clock.now().toISOString());
        // People who already attend stay valid after their profile is archived, but an archived
        // profile cannot take a meeting over.
        const newOrganizerId =
          next.organizerStaffId === previous.organizerStaffId ? null : next.organizerStaffId;
        await this.requireActiveStaff(
          auth.scope,
          next.participantStaffIds.filter(
            (staffId) =>
              staffId === newOrganizerId || !previous.participantStaffIds.includes(staffId)
          ),
          tx
        );
        return this.save(auth, next, "meeting.updated", tx, previous);
      }
    );
  }

  copy(id: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const input = CopyTeamMeetingSchema.parse(body);
    return this.command(["meeting.copy", id, input], key, ctx, async (auth, tx) => {
      if (
        (await this.repo.countMeetings(auth.scope, tx)) >= TEAM_MEETINGS_LIMITS.meetingsPerWorkspace
      ) {
        throw new TeamMeetingsRuleViolation(
          "MEETING_LIMIT_EXCEEDED",
          `A workspace keeps at most ${TEAM_MEETINGS_LIMITS.meetingsPerWorkspace} meetings`
        );
      }
      const source = await this.readable(auth, id, tx);
      // Coordinate with People archival before reading who is still active.
      await this.staff.lock(auth.scope, tx);
      const active = (await this.staff.list(auth.scope, tx)).filter(
        (profile) => !profile.archivedAt
      );
      const next = copyMeeting(source, input, auth.actor, {
        id: randomUUID(),
        now: this.clock.now().toISOString(),
        newItemId: randomUUID,
        activeStaffIds: new Set(active.map((profile) => profile.id)),
      });
      return this.save(auth, next, "meeting.copied", tx, undefined, { sourceMeetingId: id });
    });
  }

  addAgendaItem(id: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const input = AddAgendaItemSchema.parse(body);
    const link = this.linkCheck(input.link, ctx);
    return this.command(
      ["agenda.add", id, input],
      key,
      ctx,
      async (auth, tx) => {
        const previous = await this.readable(auth, id, tx);
        link.require();
        const itemId = randomUUID();
        const next = addAgendaItem(previous, input, auth.actor, {
          id: itemId,
          now: this.clock.now().toISOString(),
        });
        const proposed = next.agenda.at(-1)?.state === "PROPOSED";
        return this.save(
          auth,
          next,
          proposed ? "agenda.item-proposed" : "agenda.item-added",
          tx,
          previous,
          { itemId }
        );
      },
      link.prepare
    );
  }

  updateAgendaItem(
    id: string,
    itemId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ) {
    const { expectedVersion, ...input } = UpdateAgendaItemSchema.parse(body);
    const link = this.linkCheck(input.link, ctx);
    return this.command(
      ["agenda.update", id, itemId, input, expectedVersion],
      key,
      ctx,
      async (auth, tx) => {
        const previous = await this.current(auth, id, expectedVersion, tx);
        const before = previous.agenda.find((item) => item.id === itemId)?.link ?? null;
        // A link that stays as it was is not checked again: its reader is checked on every read.
        if (input.link && (before?.kind !== input.link.kind || before.id !== input.link.id)) {
          link.require();
        }
        const next = updateAgendaItem(
          previous,
          itemId,
          input,
          auth.actor,
          this.clock.now().toISOString()
        );
        return this.save(auth, next, "agenda.item-updated", tx, previous, { itemId });
      },
      link.prepare
    );
  }

  acceptAgendaItem(
    id: string,
    itemId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ) {
    const { expectedVersion } = AgendaItemVersionSchema.parse(body);
    return this.command(
      ["agenda.accept", id, itemId, expectedVersion],
      key,
      ctx,
      async (auth, tx) => {
        const previous = await this.current(auth, id, expectedVersion, tx);
        const next = acceptAgendaItem(previous, itemId, auth.actor, this.clock.now().toISOString());
        return this.save(auth, next, "agenda.item-accepted", tx, previous, { itemId });
      }
    );
  }

  removeAgendaItem(
    id: string,
    itemId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ) {
    const { expectedVersion } = AgendaItemVersionSchema.parse(body);
    return this.command(
      ["agenda.remove", id, itemId, expectedVersion],
      key,
      ctx,
      async (auth, tx) => {
        const previous = await this.current(auth, id, expectedVersion, tx);
        const next = removeAgendaItem(previous, itemId, auth.actor, this.clock.now().toISOString());
        return this.save(auth, next, "agenda.item-removed", tx, previous, { itemId });
      }
    );
  }

  reorderAgenda(id: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const { expectedVersion, itemIds } = ReorderAgendaSchema.parse(body);
    return this.command(
      ["agenda.reorder", id, itemIds, expectedVersion],
      key,
      ctx,
      async (auth, tx) => {
        const previous = await this.current(auth, id, expectedVersion, tx);
        const next = reorderAgenda(previous, itemIds, auth.actor, this.clock.now().toISOString());
        return this.save(auth, next, "agenda.reordered", tx, previous);
      }
    );
  }

  /** Any participant writes down what was decided about an agenda item. */
  recordDecision(id: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const input = RecordDecisionSchema.parse(body);
    return this.command(["decision.record", id, input], key, ctx, async (auth, tx) => {
      const previous = await this.readable(auth, id, tx);
      const decisionId = randomUUID();
      const next = recordDecision(previous, input, auth.actor, {
        id: decisionId,
        now: this.clock.now().toISOString(),
      });
      return this.save(auth, next, "decision.recorded", tx, previous, { decisionId });
    });
  }

  updateDecision(
    id: string,
    decisionId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ) {
    const { expectedVersion, text } = UpdateDecisionSchema.parse(body);
    return this.command(
      ["decision.update", id, decisionId, text, expectedVersion],
      key,
      ctx,
      async (auth, tx) => {
        const previous = await this.current(auth, id, expectedVersion, tx);
        const next = updateDecision(
          previous,
          decisionId,
          text,
          auth.actor,
          this.clock.now().toISOString()
        );
        return this.save(auth, next, "decision.updated", tx, previous, { decisionId });
      }
    );
  }

  /** On a closed meeting: adds an entry that refers to the decision it corrects. */
  correctDecision(
    id: string,
    decisionId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ) {
    const { text } = CorrectDecisionSchema.parse(body);
    return this.command(["decision.correct", id, decisionId, text], key, ctx, async (auth, tx) => {
      const previous = await this.readable(auth, id, tx);
      const correctionId = randomUUID();
      const next = correctDecision(previous, decisionId, text, auth.actor, {
        id: correctionId,
        now: this.clock.now().toISOString(),
      });
      return this.save(auth, next, "decision.corrected", tx, previous, {
        decisionId: correctionId,
        correctsDecisionId: decisionId,
      });
    });
  }

  /** The organizer closes the meeting; its details, agenda and decisions are final after that. */
  close(id: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const { expectedVersion } = CloseTeamMeetingSchema.parse(body);
    return this.command(["meeting.close", id, expectedVersion], key, ctx, async (auth, tx) => {
      const previous = await this.current(auth, id, expectedVersion, tx);
      const next = closeMeeting(previous, auth.actor, this.clock.now().toISOString());
      return this.save(auth, next, "meeting.closed", tx, previous);
    });
  }

  private async command(
    fingerprint: unknown,
    key: string | undefined,
    ctx: UseCaseContext,
    run: (auth: TeamMeetingsAuthorization, tx: TransactionContext) => Promise<TeamMeeting>,
    prepare?: () => Promise<void>
  ): Promise<TeamMeetingDetail> {
    const { auth, meeting } = await this.runner.execute<{
      auth: TeamMeetingsAuthorization;
      meeting: TeamMeeting;
    }>({
      ctx,
      idempotencyKey: key,
      fingerprint,
      prepare,
      run: async (auth, tx) => {
        const meeting = await run(auth, tx);
        const reference: TeamMeetingsResultReference = { kind: "meeting", id: meeting.id };
        return { result: { auth, meeting }, reference };
      },
      // A retry reads the meeting as it is now; it may be newer than the first response.
      replay: async (auth, reference, tx) => ({
        auth,
        meeting: await this.readable(auth, reference.id, tx),
      }),
    });
    // After the commit: the titles of linked records come from other apps, which must not be
    // asked while this command holds the workspace lock.
    return this.view(auth, meeting, ctx);
  }

  /** The meeting when this person may open it, otherwise null. */
  private async find(
    auth: TeamMeetingsAuthorization,
    id: string,
    tx?: TransactionContext
  ): Promise<TeamMeeting | null> {
    const meeting = await this.repo.getMeeting(auth.scope, id, tx);
    return meeting &&
      meeting.workspaceId === auth.scope.workspaceId &&
      canReadMeeting(meeting, auth.actor)
      ? meeting
      : null;
  }

  /** The meeting, or the same "not found" for a missing one and one the reader may not see. */
  private async readable(
    auth: TeamMeetingsAuthorization,
    id: string,
    tx?: TransactionContext
  ): Promise<TeamMeeting> {
    const meeting = await this.find(auth, id, tx);
    if (!meeting) {
      throw new NotFoundException({
        message: "Meeting not found",
        code: "TeamMeetings:MEETING_NOT_FOUND",
      });
    }
    return meeting;
  }

  private async current(
    auth: TeamMeetingsAuthorization,
    id: string,
    expectedVersion: number,
    tx: TransactionContext
  ): Promise<TeamMeeting> {
    const meeting = await this.readable(auth, id, tx);
    if (meeting.version !== expectedVersion) {
      throw staleVersion();
    }
    return meeting;
  }

  private async save(
    auth: TeamMeetingsAuthorization,
    meeting: TeamMeeting,
    action: AuditAction,
    tx: TransactionContext,
    previous?: TeamMeeting,
    metadata: Record<string, string> = {}
  ): Promise<TeamMeeting> {
    if (previous && previous.version === meeting.version) {
      // Nothing changed: no version, no audit row.
      return meeting;
    }
    await this.repo.saveMeeting(auth.scope, meeting, tx);
    await this.audit.log(
      {
        tenantId: auth.scope.tenantId,
        userId: auth.actor.userId,
        action: `team-meetings.${action}`,
        entityType: "TeamMeeting",
        entityId: meeting.id,
        metadata: { workspaceId: auth.scope.workspaceId, version: meeting.version, ...metadata },
      },
      tx
    );
    return meeting;
  }

  /** Participants are chosen from active People profiles of this workspace. */
  private async requireActiveStaff(
    scope: TeamMeetingsScope,
    staffIds: readonly string[],
    tx: TransactionContext
  ) {
    if (!staffIds.length) {
      return;
    }
    // Coordinate with People archival before reading the profiles.
    await this.staff.lock(scope, tx);
    for (const staffId of staffIds) {
      const profile = await this.staff.get(scope, staffId, tx);
      if (!profile || profile.archivedAt) {
        throw new TeamMeetingsRuleViolation(
          "STAFF_UNAVAILABLE",
          "Choose active staff members of this workspace"
        );
      }
    }
  }

  /**
   * Whether this person may open the record an item links to: `prepare` asks the owning app
   * before the transaction, `require` refuses inside it. Access lost in between is harmless,
   * because every reader of the item is checked again when it is shown. When the owning app
   * cannot answer, only a command that needs the answer fails: a retry of a command that was
   * already applied still gets its recorded result.
   */
  private linkCheck(link: AgendaLink | null | undefined, ctx: UseCaseContext) {
    let readable = false;
    let failure: { error: unknown } | undefined;
    return {
      prepare: async () => {
        try {
          readable = !link || (await this.links.canRead(link, ctx));
        } catch (error: unknown) {
          failure = { error };
        }
      },
      require: () => {
        if (failure) {
          throw failure.error;
        }
        if (link && !readable) {
          throw new TeamMeetingsRuleViolation(
            "LINK_UNAVAILABLE",
            link.kind === "procedure"
              ? "This procedure does not exist or you may not read it"
              : "This document does not exist or you may not read it"
          );
        }
      },
    };
  }

  /**
   * `null` when this reader may not open the record, and also while its app cannot answer: one
   * failed lookup must not take the whole meeting, or the answer to a saved command, with it.
   * The stored link is untouched and shows again once the app answers.
   */
  private async linkTitle(link: AgendaLink, ctx: UseCaseContext): Promise<string | null> {
    try {
      return await this.links.titleOf(link, ctx);
    } catch (error: unknown) {
      this.logger.warn(
        `Title of a linked ${link.kind} could not be read: ${error instanceof Error ? error.message : "unknown error"}`
      );
      return null;
    }
  }

  private async directory(scope: TeamMeetingsScope) {
    return new Map((await this.staff.list(scope)).map((profile) => [profile.id, profile]));
  }

  private async view(
    auth: TeamMeetingsAuthorization,
    meeting: TeamMeeting,
    ctx: UseCaseContext
  ): Promise<TeamMeetingDetail> {
    const directory = await this.directory(auth.scope);
    // The earlier meeting may be deleted, or may be one this reader did not attend.
    const previous = meeting.previousMeetingId
      ? await this.find(auth, meeting.previousMeetingId)
      : null;
    const {
      agenda,
      participantStaffIds,
      organizerStaffId,
      decisions,
      actions,
      minutes,
      ...stored
    } = meeting;
    const open = meeting.status === "OPEN";
    const reader = canReadMeeting(meeting, auth.actor);
    const editor = canEditMeeting(meeting, auth.actor);
    // The creating account is kept for the audit trail, not shown to readers.
    const fields = omitCreator(stored);
    return {
      ...fields,
      previousMeetingId: previous?.id ?? null,
      organizer: personOf(organizerStaffId, directory),
      participants: participantStaffIds.map((staffId) => personOf(staffId, directory)),
      agenda: await Promise.all(
        agenda.map(async ({ link, ...item }) => {
          const title = link ? await this.linkTitle(link, ctx) : null;
          return {
            ...item,
            link: !link
              ? null
              : title === null
                ? { kind: link.kind, status: "unavailable" as const }
                : { ...link, status: "available" as const, title },
            owner: item.ownerStaffId ? personOf(item.ownerStaffId, directory) : null,
            addedBy: item.addedByStaffId ? personOf(item.addedByStaffId, directory) : null,
            canEdit: open && canEditAgendaItem(meeting, { ...item, link }, auth.actor),
          };
        })
      ),
      decisions: decisions.map(
        ({ recordedByStaffId, recordedByUserId: _recordedByUserId, ...decision }) => ({
          ...decision,
          recordedBy: recordedByStaffId ? personOf(recordedByStaffId, directory) : null,
          canEdit: canEditDecision(
            meeting,
            { ...decision, recordedByStaffId, recordedByUserId: _recordedByUserId },
            auth.actor
          ),
        })
      ),
      actionCount: actions.length,
      minutesCount: minutes.length,
      viewerStaffId: auth.actor.staffId,
      access: {
        canManage: auth.actor.canManage,
        canEdit: open && editor,
        canPropose: open && reader,
        canRecordDecisions: open && reader,
        canCorrectDecisions: !open && reader,
        canClose: open && editor,
        canDelete: editor,
        canCopy: editor,
        assistance: auth.assistance,
      },
    };
  }
}

function omitCreator<T extends { createdByUserId?: string }>(
  record: T
): Omit<T, "createdByUserId"> {
  const copy: Partial<T> = { ...record };
  delete copy.createdByUserId;
  return copy as Omit<T, "createdByUserId">;
}

function requireProfile(actor: MeetingActor) {
  if (!actor.canManage && actor.staffId === null) {
    throw new TeamMeetingsRuleViolation(
      "STAFF_PROFILE_REQUIRED",
      "Your account needs a staff profile to organize a meeting"
    );
  }
}

function personOf(staffId: string, directory: StaffDirectory): TeamMeetingPerson {
  const profile = directory.get(staffId);
  return {
    staffId,
    displayName: profile?.displayName ?? "",
    archived: !profile || Boolean(profile.archivedAt),
  };
}

function summaryOf(
  meeting: TeamMeetingOverview,
  directory: StaffDirectory,
  readableIds: ReadonlySet<string>
): TeamMeetingSummary {
  const { previousMeetingId } = meeting;
  return {
    id: meeting.id,
    version: meeting.version,
    title: meeting.title,
    startsAt: meeting.startsAt,
    durationMinutes: meeting.durationMinutes,
    organizer: personOf(meeting.organizerStaffId, directory),
    participantCount: meeting.participantStaffIds.length,
    agendaItemCount: meeting.agendaItemCount,
    openAgendaItemCount: meeting.openAgendaItemCount,
    previousMeetingId:
      previousMeetingId && readableIds.has(previousMeetingId) ? previousMeetingId : null,
    status: meeting.status,
    decisionCount: meeting.decisionCount,
    actionCount: meeting.actionCount,
  };
}
