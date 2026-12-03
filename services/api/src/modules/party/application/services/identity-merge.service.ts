import { Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import {
  IdentityMergeFieldSchema,
  type IdentityMergeRecord,
  type IdentityMergePreview,
  type MergeIdentities,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  ForbiddenError,
  NotFoundError,
  ConflictError,
  ValidationError,
  type AuditPort,
  type OutboxPort,
  type TransactionalIdempotencyPort,
  type UseCaseContext,
  type TransactionContext,
} from "@corely/kernel";
import {
  IDENTITY_MERGE_REPO,
  type IdentityMergeRepository,
} from "../ports/identity-merge-repository.port";
import { PARTY_COMPANY_PORT, type PartyCompanyPort } from "../ports/party-company.port";
import { duplicateEvidence } from "../../domain/identity-matching";

@Injectable()
export class IdentityMergeService {
  constructor(
    @Inject(IDENTITY_MERGE_REPO) private readonly repo: IdentityMergeRepository,
    @Inject(PARTY_COMPANY_PORT) private readonly locks: PartyCompanyPort,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT) private readonly commands: TransactionalIdempotencyPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort
  ) {}
  private async record(id: string, ctx: UseCaseContext, tx?: TransactionContext) {
    if (!ctx.tenantId || !ctx.userId) {
      throw new ForbiddenError("Authenticated tenant scope required");
    }
    const record = await this.repo.get(ctx.tenantId, id, tx);
    if (!record || !record.roles.some((role) => role === "CUSTOMER" || role === "CONTACT")) {
      throw new NotFoundError("Identity not found");
    }
    if (record.roles.some((role) => !["CUSTOMER", "CONTACT", "SUPPLIER"].includes(role))) {
      throw new ForbiddenError("This identity has roles requiring a separate review");
    }
    return record;
  }
  async duplicates(id: string, ctx: UseCaseContext) {
    const source = await this.record(id, ctx);
    if (source.archivedAt || source.mergedIntoPartyId) {
      return { items: [] };
    }
    const candidates = await this.repo.candidates(ctx.tenantId, source);
    return {
      items: candidates
        .filter(
          (candidate) =>
            !candidate.archivedAt &&
            !candidate.mergedIntoPartyId &&
            !candidate.roles.some((role) => !["CUSTOMER", "CONTACT", "SUPPLIER"].includes(role))
        )
        .map((candidate) => {
          const reasons = duplicateEvidence(source, candidate);
          return {
            id: candidate.id,
            displayName: candidate.values.displayName ?? "",
            kind: candidate.kind,
            reasons,
            score: reasons.reduce(
              (sum, reason) => sum + (reason === "email" ? 100 : reason === "phone" ? 80 : 40),
              0
            ),
          };
        })
        .filter((candidate) => candidate.reasons.length)
        .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)),
    };
  }
  async preview(
    sourceId: string,
    targetId: string,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<IdentityMergePreview> {
    const source = await this.record(sourceId, ctx, tx);
    const target = await this.record(targetId, ctx, tx);
    return this.describe(source, target);
  }
  private describe(source: IdentityMergeRecord, target: IdentityMergeRecord): IdentityMergePreview {
    const blockers: IdentityMergePreview["blockers"] = [];
    if (source.id === target.id) {
      blockers.push("same-record");
    }
    if (source.kind !== target.kind) {
      blockers.push("kind");
    }
    if (source.archivedAt || target.archivedAt) {
      blockers.push("archived");
    }
    if (source.mergedIntoPartyId || target.mergedIntoPartyId) {
      blockers.push("already-merged");
    }
    const tax = (record: IdentityMergeRecord) =>
      record.values.vatId?.replace(/\s/g, "").toUpperCase();
    if (tax(source) && tax(target) && tax(source) !== tax(target)) {
      blockers.push("tax");
    }
    if (
      source.contacts.length + target.contacts.length > 200 ||
      Buffer.byteLength(JSON.stringify([source, target])) > 750_000
    ) {
      blockers.push("limit");
    }
    const defaults = Object.fromEntries(
      IdentityMergeFieldSchema.options.map((field) => [
        field,
        target.values[field] ? "target" : "source",
      ])
    ) as IdentityMergePreview["defaults"];
    return {
      source,
      target,
      blockers,
      defaults,
      reasons: duplicateEvidence(source, target),
      token: createHash("sha256")
        .update(JSON.stringify([source, target]))
        .digest("hex"),
    };
  }
  async merge(sourceId: string, input: MergeIdentities, ctx: UseCaseContext) {
    await this.record(sourceId, ctx);
    await this.record(input.targetId, ctx);
    const { idempotencyKey, ...request } = input;
    return this.commands.runTransactional(
      JSON.stringify(["party.identity.merge", ctx.tenantId, ctx.userId, idempotencyKey]),
      async (tx) => {
        await this.locks.lock(ctx.tenantId, [sourceId, input.targetId], tx);
        const preview = await this.preview(sourceId, input.targetId, ctx, tx);
        if (preview.token !== input.previewToken) {
          throw new ConflictError("Identity changed; review a fresh preview");
        }
        if (preview.blockers.length) {
          throw new ValidationError("Resolve merge blockers before continuing", {
            blockers: preview.blockers,
          });
        }
        await this.repo.apply(
          ctx.tenantId,
          preview.source,
          preview.target,
          { ...preview.defaults, ...input.choices },
          ctx.userId!,
          tx
        );
        const result = { sourceId, targetId: input.targetId };
        await this.audit.log(
          {
            tenantId: ctx.tenantId,
            userId: ctx.userId!,
            action: "party.identity.merged",
            entityType: "party",
            entityId: input.targetId,
            metadata: { ...result, choices: input.choices },
          },
          tx
        );
        await this.outbox.enqueue(
          { tenantId: ctx.tenantId, eventType: "party.identity.merged", payload: result },
          tx
        );
        return result;
      },
      createHash("sha256")
        .update(JSON.stringify([sourceId, request]))
        .digest("hex")
    );
  }
}
