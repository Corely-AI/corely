import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  SaveCrmMeetingSchema,
  TransitionCrmMeetingSchema,
  CrmCalendarRangeSchema,
  ListCrmMeetingsSchema,
  type SaveCrmMeeting,
  type CrmMeeting,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  ConflictError,
  NotFoundError,
  ValidationError,
  type AuditPort,
  type OutboxPort,
  type TransactionalIdempotencyPort,
  type UseCaseContext,
  type TransactionContext,
} from "@corely/kernel";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import { ActivityEntity } from "../../domain/activity.entity";
import {
  CRM_CALENDAR_PORT,
  type CrmCalendarPort,
  type CalendarOwner,
} from "../ports/crm-calendar.port";
import { ACTIVITY_REPO_PORT, type ActivityRepoPort } from "../ports/activity-repository.port";
import { CrmJobAccessService } from "./crm-job-access.service";
import { CrmRecordLinksService } from "./crm-record-links.service";
@Injectable()
export class CrmCalendarService {
  constructor(
    private readonly access: CrmJobAccessService,
    private readonly links: CrmRecordLinksService,
    @Inject(CRM_CALENDAR_PORT) private readonly calendar: CrmCalendarPort,
    @Inject(ACTIVITY_REPO_PORT) private readonly activities: ActivityRepoPort,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT) private readonly commands: TransactionalIdempotencyPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}
  private async owner(
    ctx: UseCaseContext,
    manage = false,
    tx?: TransactionContext
  ): Promise<CalendarOwner> {
    return this.access.assert(
      ctx,
      [
        "crm.deals.read",
        "crm.activities.read",
        manage ? "crm.calendar.manage" : "crm.calendar.read",
        ...(manage ? ["crm.activities.manage"] : []),
      ],
      tx
    );
  }
  private async target(ctx: UseCaseContext, target: CrmMeeting["target"], tx?: TransactionContext) {
    if (target.type === "party") {
      await this.access.assert(ctx, ["party.customers.read"], tx);
    }
    await this.links.assertValid(ctx.tenantId, this.linkFields(target), tx);
  }
  private linkFields(target: CrmMeeting["target"]) {
    return target.type === "party"
      ? { partyId: target.id }
      : target.type === "deal"
        ? { dealId: target.id }
        : { leadId: target.id };
  }
  private async record(
    owner: CalendarOwner,
    meeting: CrmMeeting,
    ctx: UseCaseContext,
    tx: TransactionContext
  ) {
    await this.target(ctx, meeting.target, tx);
    const existing = await this.activities.findById(owner.tenantId, meeting.id, tx),
      now = this.clock.now();
    const activity =
      existing ||
      ActivityEntity.create({
        id: meeting.id,
        tenantId: owner.tenantId,
        type: "MEETING",
        subject: "Busy",
        ...this.linkFields(meeting.target),
        activityDate: new Date(meeting.startsAt),
        dueAt: new Date(meeting.endsAt),
        assignedToUserId: owner.userId,
        ownerId: owner.userId,
        createdByUserId: owner.userId,
        createdAt: now,
        metadata: { crmCalendarManaged: true, crmCalendarWorkspaceId: owner.workspaceId },
      });
    if (existing) {
      if (
        existing.type !== "MEETING" ||
        existing.metadata?.crmCalendarManaged !== true ||
        existing.createdByUserId !== owner.userId
      ) {
        throw new ConflictError("Meeting ownership changed");
      }
      if (meeting.status !== "OPEN") {
        if (existing.status !== "OPEN") {
          throw new ConflictError("Meeting is already closed");
        }
        if (meeting.status === "COMPLETED") {
          activity.complete(now, now);
        } else {
          activity.cancel(now);
        }
      } else {
        activity.updateActivity(
          {
            subject: "Busy",
            activityDate: new Date(meeting.startsAt),
            dueAt: new Date(meeting.endsAt),
          },
          now
        );
      }
    }
    await (existing
      ? this.activities.update(owner.tenantId, activity, tx)
      : this.activities.create(owner.tenantId, activity, tx));
    await this.calendar.save(owner, meeting, tx);
    const payload = {
      workspaceId: owner.workspaceId,
      ownerUserId: owner.userId,
      meetingId: meeting.id,
      version: meeting.version,
      status: meeting.status,
    };
    await this.audit.log(
      {
        tenantId: owner.tenantId,
        userId: owner.userId,
        action: "crm.meeting.changed",
        entityType: "crm.meeting",
        entityId: meeting.id,
        metadata: payload,
      },
      tx
    );
    await this.outbox.enqueue(
      { tenantId: owner.tenantId, eventType: "crm.meeting.changed", payload },
      tx
    );
    await this.owner(ctx, true, tx);
    return meeting;
  }
  async list(ctx: UseCaseContext, raw: { from: string; to: string }) {
    const range = CrmCalendarRangeSchema.parse(raw),
      owner = await this.owner(ctx);
    const rows = await this.calendar.list(owner, range.from, range.to);
    const items = [];
    for (const meeting of rows.slice(0, 200)) {
      try {
        await this.target(ctx, meeting.target);
        items.push(meeting);
      } catch (error) {
        if (error instanceof NotFoundError) {
          continue;
        }
        throw error;
      }
    }
    await this.owner(ctx);
    items.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));
    return ListCrmMeetingsSchema.parse({ items, hasMore: rows.length > 200 });
  }
  async save(ctx: UseCaseContext, raw: SaveCrmMeeting, id?: string) {
    const input = SaveCrmMeetingSchema.parse(raw),
      owner = await this.owner(ctx, true);
    const { expectedVersion, idempotencyKey, ...fields } = input;
    await this.target(ctx, input.target);
    const result = await this.commands.runTransactional(
      JSON.stringify(["crm.meeting.save", owner, id || "new", idempotencyKey]),
      async (tx) => {
        await this.owner(ctx, true, tx);
        const meetingId = id || randomUUID();
        await this.calendar.lock(owner, meetingId, tx);
        const current = await this.calendar.get(owner, meetingId, tx);
        if (id && !current) {
          throw new NotFoundError("Meeting not found");
        }
        if ((current?.version || 0) !== expectedVersion) {
          throw new ConflictError("Meeting changed; reload before saving");
        }
        if (current && current.status !== "OPEN") {
          throw new ValidationError("A closed meeting cannot be changed");
        }
        if (current && JSON.stringify(current.target) !== JSON.stringify(input.target)) {
          throw new ValidationError("A meeting record link cannot be changed");
        }
        const meeting: CrmMeeting = {
          ...fields,
          id: meetingId,
          workspaceId: owner.workspaceId,
          ownerUserId: owner.userId,
          version: expectedVersion + 1,
          status: "OPEN",
        };
        return this.record(owner, meeting, ctx, tx);
      },
      stableDigest({ fields, expectedVersion })
    );
    await this.owner(ctx, true);
    await this.target(ctx, result.target);
    return result;
  }
  async transition(ctx: UseCaseContext, id: string, raw: unknown) {
    const input = TransitionCrmMeetingSchema.parse(raw),
      owner = await this.owner(ctx, true);
    const existing = await this.calendar.get(owner, id);
    if (!existing) {
      throw new NotFoundError("Meeting not found");
    }
    await this.target(ctx, existing.target);
    const result = await this.commands.runTransactional(
      JSON.stringify(["crm.meeting.transition", owner, id, input.idempotencyKey]),
      async (tx) => {
        await this.owner(ctx, true, tx);
        await this.calendar.lock(owner, id, tx);
        const current = await this.calendar.get(owner, id, tx);
        if (!current) {
          throw new NotFoundError("Meeting not found");
        }
        if (current.version !== input.expectedVersion) {
          throw new ConflictError("Meeting changed; reload before continuing");
        }
        return this.record(
          owner,
          { ...current, status: input.status, version: current.version + 1 },
          ctx,
          tx
        );
      },
      stableDigest({ status: input.status, expectedVersion: input.expectedVersion })
    );
    await this.owner(ctx, true);
    await this.target(ctx, result.target);
    return result;
  }
}
