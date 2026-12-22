import { Inject, Injectable } from "@nestjs/common";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  ConflictError,
  NotFoundError,
  type AuditPort,
  type OutboxPort,
  type UnitOfWorkPort,
  type UseCaseContext,
  type TransactionContext,
} from "@corely/kernel";
import type { LeadStatus, UpdateLeadStatus } from "@corely/contracts";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { CrmNoReplyReminderService } from "./crm-no-reply-reminder.service";
import { LEAD_REPO_PORT, type LeadRepoPort } from "../ports/lead-repository.port";

@Injectable()
export class LeadStatusService {
  constructor(
    @Inject(LEAD_REPO_PORT) private readonly leads: LeadRepoPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    private readonly reminders: CrmNoReplyReminderService
  ) {}

  async manual(ctx: UseCaseContext, id: string, input: UpdateLeadStatus) {
    return this.uow.withinTransaction(async (tx) => {
      const current = await this.leads.findById(ctx.tenantId, id, tx);
      if (!current) {
        throw new NotFoundError("Lead not found");
      }
      if (current.status === input.status) {
        return { status: input.status };
      }
      const changed = await this.change(
        ctx,
        id,
        input.expectedStatus,
        input.status,
        this.clock.now(),
        "manual",
        tx
      );
      if (!changed) {
        throw new ConflictError("Lead status changed. Reload before saving.");
      }
      return { status: input.status };
    });
  }

  async change(
    ctx: UseCaseContext,
    id: string,
    from: LeadStatus,
    to: LeadStatus,
    at: Date,
    reason: "manual" | "outreach_accepted" | "human_reply",
    tx: TransactionContext,
    sourceMessageId?: string
  ) {
    if (!(await this.leads.changeStatus(ctx.tenantId, id, from, to, at, tx, reason))) {
      return false;
    }
    if (to === "DISQUALIFIED" || to === "CONVERTED") {
      await this.reminders.cancel(ctx.tenantId, { reason: "LEAD_CLOSED", leadId: id }, tx);
    }
    const payload = {
      leadId: id,
      workspaceId: ctx.workspaceId,
      actorUserId: ctx.userId ?? null,
      from,
      to,
      reason,
      changedAt: at.toISOString(),
      sourceMessageId: sourceMessageId ?? null,
    };
    await this.audit.log(
      {
        tenantId: ctx.tenantId,
        userId: ctx.userId ?? "system",
        entityType: "crm.lead",
        entityId: id,
        action: "crm.lead.status.changed",
        metadata: payload,
      },
      tx
    );
    await this.outbox.enqueue(
      {
        tenantId: ctx.tenantId,
        eventType: "crm.lead.status.changed",
        payload,
      },
      tx
    );
    return true;
  }
}
