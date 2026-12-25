import { Inject, Injectable } from "@nestjs/common";
import {
  CrmMailboxPolicySchema,
  CrmMailboxPolicyViewSchema,
  SetCrmMailboxPolicySchema,
  type CrmMailboxPolicy,
  type SetCrmMailboxPolicy,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  type AuditPort,
  type OutboxPort,
  type TransactionalIdempotencyPort,
  type UseCaseContext,
  type TransactionContext,
} from "@corely/kernel";
import { CrmJobAccessService } from "../../../crm";
import { IntegrationConnectionResolverService } from "../../../integrations";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import {
  CRM_MAILBOX_REPOSITORY_PORT,
  type CrmMailboxRepositoryPort,
  type CrmMailboxRecord,
} from "../ports/crm-mailbox-repository.port";
import {
  MAILBOX_POLICY_PORT,
  type MailboxPolicyPort,
  type StoredMailboxPolicy,
} from "../ports/mailbox-policy.port";
type Capability = "read" | "send" | "share";
@Injectable()
export class MailboxPolicyService {
  constructor(
    private readonly access: CrmJobAccessService,
    private readonly connections: IntegrationConnectionResolverService,
    @Inject(CRM_MAILBOX_REPOSITORY_PORT) private readonly mailboxes: CrmMailboxRepositoryPort,
    @Inject(MAILBOX_POLICY_PORT) private readonly policies: MailboxPolicyPort,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT) private readonly commands: TransactionalIdempotencyPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}
  async assertManager(ctx: UseCaseContext, tx?: TransactionContext) {
    return this.access.assert(ctx, ["crm.deals.read", "crm.mailboxes.manage"], tx);
  }
  async connection(
    mailbox: Pick<
      CrmMailboxRecord,
      "tenantId" | "workspaceId" | "integrationConnectionId" | "address"
    > & { providerKind?: string },
    requireActive: boolean
  ) {
    const entity = await this.connections.describeById(
      mailbox.tenantId,
      mailbox.integrationConnectionId
    );
    const connection = entity.toObject();
    if (
      connection.workspaceId !== mailbox.workspaceId ||
      (mailbox.providerKind && connection.kind !== mailbox.providerKind) ||
      !["google_gmail", "microsoft_graph_mail", "resend"].includes(connection.kind)
    ) {
      throw new ForbiddenError("The connection does not belong to this mailbox");
    }
    if (
      requireActive &&
      (connection.status !== "active" || !this.connections.hasUsableCredentials(entity))
    ) {
      throw new ForbiddenError("An active mail connection is required");
    }
    return {
      updatedAt: entity.toDto().updatedAt,
      status: connection.status,
      kind: connection.kind,
      readsInbox: this.connections.readsInbox(entity),
      fingerprint: this.connections.fingerprint(entity),
      binding: stableDigest({
        connectionVersion: this.connections.fingerprint(entity),
        address: mailbox.address.toLowerCase(),
      }),
    };
  }
  /** Whether received mail can be read through a mailbox's connection; false means it only sends. */
  async readsInbox(tenantId: string, connectionId: string): Promise<boolean> {
    return this.connections.readsInbox(await this.connections.describeById(tenantId, connectionId));
  }
  private async mailbox(ctx: UseCaseContext, mailboxId: string) {
    const row = await this.mailboxes.findMailboxById(ctx.tenantId, mailboxId);
    if (!row || row.workspaceId !== ctx.workspaceId) {
      throw new NotFoundError("Mailbox not found");
    }
    return row;
  }
  private owner(mailbox: CrmMailboxRecord) {
    return { tenantId: mailbox.tenantId, workspaceId: mailbox.workspaceId, mailboxId: mailbox.id };
  }
  private publicPolicy(policy: StoredMailboxPolicy): CrmMailboxPolicy {
    const { credentialBinding: _credentialBinding, ...publicPolicy } = policy;
    return CrmMailboxPolicySchema.parse(publicPolicy);
  }
  async get(ctx: UseCaseContext, mailboxId: string) {
    await this.assertManager(ctx);
    const mailbox = await this.mailbox(ctx, mailboxId);
    const stored = await this.policies.get(this.owner(mailbox));
    const connection = await this.connection(mailbox, false);
    await this.assertManager(ctx);
    return CrmMailboxPolicyViewSchema.parse({
      ...(stored
        ? this.publicPolicy(stored)
        : {
            mailboxId,
            version: 0,
            ownerUserId: null,
            consentedAt: null,
            enabled: false,
            readerUserIds: [],
            senderUserIds: [],
            blockedRecipients: [],
            allowRecordSharing: false,
            syncSince: null,
          }),
      connectionUpdatedAt: connection.updatedAt,
      connectionVersion: connection.fingerprint,
      connectionStatus: connection.status,
      requiresReapproval: !stored || stored.credentialBinding !== connection.binding,
    });
  }
  async assert(
    ctx: UseCaseContext,
    mailboxId: string,
    capability: Capability,
    tx?: TransactionContext
  ): Promise<
    CrmMailboxPolicy & {
      connectionFingerprint?: string;
      providerKind: string;
      readsInbox: boolean;
    }
  > {
    const actor = await this.access.assert(
      ctx,
      [
        "crm.deals.read",
        capability === "send" ? "crm.mail.send" : "crm.mail.read",
        ...(capability === "send" || capability === "share" ? ["crm.activities.manage"] : []),
      ],
      tx
    );
    const mailbox = await this.mailbox(ctx, mailboxId);
    const policy = await this.policies.get(this.owner(mailbox), tx);
    if (!policy?.enabled) {
      throw new ForbiddenError("Mailbox access has not been approved or is paused");
    }
    const users = capability === "send" ? policy.senderUserIds : policy.readerUserIds;
    if (!users.includes(actor.userId) || (capability === "share" && !policy.allowRecordSharing)) {
      throw new ForbiddenError("Current mailbox access is required");
    }
    const connection = await this.connection(mailbox, true);
    if (policy.credentialBinding !== connection.binding) {
      throw new ForbiddenError("The connection changed; review mailbox access again");
    }
    return {
      ...this.publicPolicy(policy),
      connectionFingerprint: connection.fingerprint,
      providerKind: mailbox.providerKind,
      readsInbox: connection.readsInbox,
    };
  }
  async set(ctx: UseCaseContext, mailboxId: string, raw: SetCrmMailboxPolicy) {
    const input = SetCrmMailboxPolicySchema.parse(raw);
    const actor = await this.assertManager(ctx);
    const mailbox = await this.mailbox(ctx, mailboxId);
    for (const userId of new Set([...input.readerUserIds, ...input.senderUserIds])) {
      await this.access.current({ ...ctx, userId });
    }
    const { idempotencyKey, ...fields } = input;
    await this.commands.runTransactional(
      JSON.stringify([
        "crm.mailbox.policy",
        actor.tenantId,
        actor.workspaceId,
        actor.userId,
        mailboxId,
        idempotencyKey,
      ]),
      async (tx) => {
        await this.assertManager(ctx, tx);
        await this.policies.lock(this.owner(mailbox), tx);
        const current = await this.policies.get(this.owner(mailbox), tx);
        if ((current?.version ?? 0) !== input.expectedVersion) {
          throw new ConflictError("Mailbox access changed; reload before saving");
        }
        const connection = await this.connection(mailbox, input.enabled);
        if (input.enabled && connection.fingerprint !== input.connectionVersion) {
          throw new ConflictError("The connection changed; review mailbox access again");
        }
        const policy: StoredMailboxPolicy = {
          mailboxId,
          version: (current?.version ?? 0) + 1,
          ownerUserId: current?.ownerUserId ?? actor.userId,
          consentedAt: this.clock.now().toISOString(),
          credentialBinding: connection.binding,
          enabled: input.enabled,
          readerUserIds: input.readerUserIds,
          senderUserIds: input.senderUserIds,
          blockedRecipients: input.blockedRecipients,
          allowRecordSharing: input.allowRecordSharing,
          syncSince: input.syncSince,
        };
        await this.policies.save(this.owner(mailbox), policy, tx);
        if ((await this.connection(mailbox, input.enabled)).binding !== connection.binding) {
          throw new ConflictError("The connection changed; review mailbox access again");
        }
        const payload = {
          workspaceId: actor.workspaceId,
          mailboxId,
          version: policy.version,
          actorUserId: actor.userId,
          enabled: policy.enabled,
        };
        await this.audit.log(
          {
            tenantId: actor.tenantId,
            userId: actor.userId,
            action: "crm.mailbox.policy.changed",
            entityType: "crm.mailbox",
            entityId: mailboxId,
            metadata: payload,
          },
          tx
        );
        await this.outbox.enqueue(
          { tenantId: actor.tenantId, eventType: "crm.mailbox.policy.changed", payload },
          tx
        );
        return policy.version;
      },
      stableDigest(fields)
    );
    return this.get(ctx, mailboxId);
  }
}
