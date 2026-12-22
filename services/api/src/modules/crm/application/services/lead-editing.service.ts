import { createHash } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  type TransactionalIdempotencyPort,
  type AuditPort,
  type OutboxPort,
  type TransactionContext,
  type UseCaseContext,
  ValidationError,
  NotFoundError,
  ConflictError,
} from "@corely/kernel";
import { CLOSED_LEAD_STATUSES } from "@corely/contracts";
import type { UpdateLeadFields, UpdateLeadLinks, CreateLeadInput } from "@corely/contracts";
import { PARTY_QUERY_PORT, type PartyQueryPort } from "../../../party/public";
import { LEAD_REPO_PORT, type LeadRepoPort } from "../ports/lead-repository.port";
@Injectable()
export class LeadEditingService {
  constructor(
    @Inject(PARTY_QUERY_PORT) private parties: PartyQueryPort,
    @Inject(LEAD_REPO_PORT) private repo: LeadRepoPort,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT) private commands: TransactionalIdempotencyPort,
    @Inject(AUDIT_PORT) private audit: AuditPort,
    @Inject(OUTBOX_PORT) private outbox: OutboxPort
  ) {}
  async history(tenantId: string, id: string) {
    if (!(await this.parties.getSalesIdentity(tenantId, id))) {
      throw new NotFoundError("Identity not found");
    }
    return this.repo.history(tenantId, await this.parties.identityGroupIds(tenantId, id));
  }
  async validate(
    tenantId: string,
    input: Pick<CreateLeadInput, "personId" | "companyId">,
    tx?: TransactionContext
  ) {
    for (const [id, kind] of [
      [input.personId, "INDIVIDUAL"],
      [input.companyId, "ORGANIZATION"],
    ] as const) {
      if (!id) {
        continue;
      }
      const party = await this.parties.getSalesIdentity(tenantId, id, tx);
      if (!party || party.archivedAt || party.kind !== kind) {
        throw new ValidationError("Select an active record of the correct kind");
      }
    }
  }
  run<T>(
    ctx: UseCaseContext,
    action: string,
    key: string,
    input: object,
    fn: (tx: TransactionContext) => Promise<T>
  ) {
    return this.commands.runTransactional(
      JSON.stringify([action, ctx.tenantId, ctx.userId, key]),
      fn,
      createHash("sha256").update(JSON.stringify(input)).digest("hex")
    );
  }
  async updateLinks(id: string, input: UpdateLeadLinks, ctx: UseCaseContext) {
    const tenantId = ctx.tenantId;
    if (!tenantId) {
      throw new ValidationError("Tenant required");
    }
    return this.run(ctx, "crm.lead.links", input.idempotencyKey, { id, input }, async (tx) => {
      const lead = await this.getEditableLead(tenantId, id, input.linkVersion, tx);
      await this.validate(tenantId, input, tx);
      const { personId = lead.personId, companyId = lead.companyId, title } = input;
      Object.assign(lead, { personId, companyId, title, updatedAt: new Date() });
      await this.repo.update(tenantId, lead, tx);
      await this.audit.log(
        {
          tenantId,
          userId: ctx.userId ?? "system",
          action: "crm.lead.links",
          entityType: "lead",
          entityId: id,
          metadata: { personId, companyId },
        },
        tx
      );
      await this.outbox.enqueue(
        {
          tenantId,
          eventType: "crm.lead.links.updated",
          payload: { leadId: id, personId, companyId },
          correlationId: ctx.correlationId,
        },
        tx
      );
      return { id };
    });
  }

  async updateFields(id: string, input: UpdateLeadFields, ctx: UseCaseContext) {
    const { tenantId } = ctx;
    return this.run(
      ctx,
      "crm.lead.fields.updated",
      input.idempotencyKey,
      { id, input },
      async (tx) => {
        const lead = await this.getEditableLead(tenantId, id, input.linkVersion, tx);
        await this.repo.updateFields(tenantId, lead, input.fields, tx);
        const payload = {
          leadId: id,
          workspaceId: ctx.workspaceId,
          fields: Object.keys(input.fields),
        };
        await this.audit.log(
          {
            tenantId,
            userId: ctx.userId ?? "system",
            action: "crm.lead.fields.updated",
            entityType: "crm.lead",
            entityId: id,
            metadata: payload,
          },
          tx
        );
        await this.outbox.enqueue(
          {
            tenantId,
            eventType: "crm.lead.fields.updated",
            payload,
            correlationId: ctx.correlationId,
          },
          tx
        );
        return { id, linkVersion: input.linkVersion + 1 };
      }
    );
  }

  private async getEditableLead(
    tenantId: string,
    id: string,
    linkVersion: number,
    tx: TransactionContext
  ) {
    const lead = await this.repo.findById(tenantId, id, tx);
    if (!lead) {
      throw new NotFoundError("Lead not found");
    }
    if (CLOSED_LEAD_STATUSES.some((status) => status === lead.status)) {
      throw new ConflictError("Closed leads cannot be edited.");
    }
    if (lead.linkVersion !== linkVersion) {
      throw new ConflictError("Lead changed. Reload before editing.");
    }
    return lead;
  }
}
