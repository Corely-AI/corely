import { Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { PartyEmployment } from "@corely/contracts";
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
import { PARTY_QUERY_PORT, type PartyQueryPort } from "../ports/party-query.port";
import { PARTY_COMPANY_PORT, type PartyCompanyPort } from "../ports/party-company.port";

@Injectable()
export class PartyCompanyService {
  constructor(
    @Inject(PARTY_QUERY_PORT) private readonly parties: PartyQueryPort,
    @Inject(PARTY_COMPANY_PORT) private readonly links: PartyCompanyPort,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT) private readonly commands: TransactionalIdempotencyPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort
  ) {}
  async get(personId: string, ctx: UseCaseContext) {
    const person = await this.parties.getSalesIdentity(ctx.tenantId, personId);
    if (!person || person.kind !== "INDIVIDUAL") {
      throw new NotFoundError("Person not found");
    }
    return { companies: await this.links.list(ctx.tenantId, personId) };
  }
  async set(personId: string, input: PartyEmployment, ctx: UseCaseContext) {
    const expected = input.expectedCompanyIds?.slice().sort();
    const fingerprint =
      expected === undefined ? [personId, input.companyId] : [personId, input.companyId, expected];
    const hash = createHash("sha256").update(JSON.stringify(fingerprint)).digest("hex");
    const change = async (tx: TransactionContext) => {
      await this.links.lock(
        ctx.tenantId,
        [personId, ...(input.companyId ? [input.companyId] : [])],
        tx
      );
      const person = await this.parties.getSalesIdentity(ctx.tenantId, personId, tx);
      if (!person || person.kind !== "INDIVIDUAL") {
        throw new NotFoundError("Person not found");
      }
      if (person.archivedAt) {
        throw new ValidationError("Restore the person before changing their company");
      }
      if (expected !== undefined) {
        const current = await this.links.list(ctx.tenantId, personId, tx);
        const companyIds = current.map(({ id }) => id).sort();
        if (JSON.stringify(companyIds) !== JSON.stringify(expected)) {
          throw new ConflictError("This person's companies changed. Reload and retry.");
        }
      }
      if (input.companyId) {
        const company = await this.parties.getSalesIdentity(ctx.tenantId, input.companyId, tx);
        if (!company || company.kind !== "ORGANIZATION") {
          throw new NotFoundError("Company not found");
        }
        if (company.archivedAt) {
          throw new ValidationError("Choose an active company");
        }
      }
      await this.links.set(ctx.tenantId, personId, input.companyId, tx);
      const payload = { personId, companyId: input.companyId };
      await this.audit.log(
        {
          tenantId: ctx.tenantId,
          userId: ctx.userId ?? "system",
          action: "party.company.changed",
          entityType: "party",
          entityId: personId,
          metadata: payload,
        },
        tx
      );
      await this.outbox.enqueue(
        {
          tenantId: ctx.tenantId,
          eventType: "party.company.changed",
          payload,
        },
        tx
      );
      return payload;
    };
    if (ctx.transaction) {
      return change(ctx.transaction);
    }
    return this.commands.runTransactional(
      JSON.stringify(["party.company", ctx.tenantId, ctx.userId, input.idempotencyKey]),
      change,
      hash
    );
  }
}
