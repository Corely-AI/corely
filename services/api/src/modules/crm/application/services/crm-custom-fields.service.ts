import { Inject, Injectable } from "@nestjs/common";
import {
  CrmFieldSnapshotSchema,
  SetCrmFieldsSchema,
  type CrmFieldTarget,
  type SetCrmFields,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  ConflictError,
  ValidationError,
  type AuditPort,
  type OutboxPort,
  type TransactionalIdempotencyPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { CustomizationService } from "../../../customization/public";
import {
  CUSTOM_FIELDS_READ_PORT,
  CUSTOM_FIELDS_WRITE_PORT,
  type CustomFieldsReadPort,
  type CustomFieldsWritePort,
} from "../../../platform-custom-attributes/application/ports/custom-attributes.ports";
import { CrmJobAccessService } from "./crm-job-access.service";
import { CrmNavigationService } from "./crm-navigation.service";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import { normalizeCrmCustomFields } from "../../domain/crm-custom-fields";
export const crmFieldEntityType = (type: CrmFieldTarget["type"]) =>
  type === "LEADS"
    ? ("crm_lead" as const)
    : type === "DEALS"
      ? ("crm_deal" as const)
      : ("party" as const);
@Injectable()
export class CrmCustomFieldsService {
  constructor(
    private readonly access: CrmJobAccessService,
    private readonly navigation: CrmNavigationService,
    private readonly metadata: CustomizationService,
    @Inject(CUSTOM_FIELDS_READ_PORT) private readonly read: CustomFieldsReadPort,
    @Inject(CUSTOM_FIELDS_WRITE_PORT) private readonly write: CustomFieldsWritePort,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT) private readonly commands: TransactionalIdempotencyPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort
  ) {}
  private async authorize(
    target: CrmFieldTarget,
    ctx: UseCaseContext,
    write: boolean,
    tx?: TransactionContext
  ) {
    await this.access.assert(
      ctx,
      [
        "crm.deals.read",
        ...(write ? ["crm.deals.manage"] : []),
        ...(target.type === "PEOPLE" || target.type === "COMPANIES"
          ? ["party.customers.read", ...(write ? ["party.customers.manage"] : [])]
          : []),
      ],
      tx
    );
    await this.navigation.resolve(target, ctx, tx);
  }
  private async snapshot(target: CrmFieldTarget, ctx: UseCaseContext, tx?: TransactionContext) {
    const entityType = crmFieldEntityType(target.type);
    const stored = await this.read.getEntityValues(ctx.tenantId, entityType, target.id, tx);
    const definitions = await this.metadata.listCustomFields(ctx.tenantId, entityType, tx);
    if (definitions.length > 50) {
      throw new ValidationError("CRM supports at most 50 active fields per record type");
    }
    const values = Object.fromEntries(
      definitions.filter((field) => field.id in stored).map((field) => [field.id, stored[field.id]])
    );
    if (JSON.stringify(values).length > 16384) {
      throw new ValidationError("Stored custom fields exceed supported limits");
    }
    const version = stableDigest({ definitions, values });
    const parsed = CrmFieldSnapshotSchema.safeParse({
      target,
      version,
      values,
      definitions: definitions.map(({ tenantId: _tenantId, ...field }) => ({
        ...field,
        description: field.description ?? undefined,
        createdAt: field.createdAt.toISOString(),
        updatedAt: field.updatedAt.toISOString(),
      })),
    });
    if (!parsed.success) {
      throw new ValidationError("Custom field metadata exceeds supported limits");
    }
    return { snapshot: parsed.data, definitions };
  }
  async get(target: CrmFieldTarget, ctx: UseCaseContext) {
    await this.authorize(target, ctx, false);
    const { snapshot } = await this.snapshot(target, ctx);
    await this.authorize(target, ctx, false);
    return snapshot;
  }
  async set(target: CrmFieldTarget, raw: SetCrmFields, ctx: UseCaseContext) {
    const input = SetCrmFieldsSchema.parse(raw);
    await this.authorize(target, ctx, true);
    await this.commands.runTransactional(
      JSON.stringify([
        "crm.fields",
        ctx.tenantId,
        ctx.workspaceId,
        ctx.userId,
        target,
        input.idempotencyKey,
      ]),
      async (tx) => {
        await this.authorize(target, ctx, true, tx);
        const before = await this.snapshot(target, ctx, tx);
        if (before.snapshot.version !== input.expectedVersion) {
          throw new ConflictError("Fields changed; reload before saving");
        }
        const values = normalizeCrmCustomFields(before.definitions, input.values);
        await this.write.setEntityValues(
          ctx.tenantId,
          crmFieldEntityType(target.type),
          target.id,
          values,
          tx,
          true
        );
        const after = await this.snapshot(target, ctx, tx);
        if (stableDigest(before.definitions) !== stableDigest(after.definitions)) {
          throw new ConflictError("Field definitions changed; reload before saving");
        }
        await this.authorize(target, ctx, true, tx);
        const payload = {
          workspaceId: ctx.workspaceId,
          userId: ctx.userId,
          target,
          version: after.snapshot.version,
        };
        await this.audit.log(
          {
            tenantId: ctx.tenantId,
            userId: ctx.userId,
            action: "crm.fields.changed",
            entityType: "crm." + target.type.toLowerCase(),
            entityId: target.id,
            metadata: { ...payload, fieldIds: Object.keys(values) },
          },
          tx
        );
        await this.outbox.enqueue(
          { tenantId: ctx.tenantId, eventType: "crm.fields.changed", payload },
          tx
        );
        return after.snapshot.version;
      },
      stableDigest({ target, expectedVersion: input.expectedVersion, values: input.values })
    );
    return this.get(target, ctx);
  }
}
