import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import { UNIT_OF_WORK, type TransactionContext, type UnitOfWorkPort } from "@corely/kernel";
import { CrmMailboxOutreachService } from "../../../crm";
import {
  CRM_MAILBOX_REPOSITORY_PORT,
  type CrmMailboxRepositoryPort,
} from "../ports/crm-mailbox-repository.port";

const statusSchema = z.enum(["DELIVERED", "FAILED"]);
type Scope = { tenantId: string; workspaceId: string };
const pendingReplySchema = z.object({
  reference: z.string(),
  mailboxId: z.string(),
  inboundId: z.string(),
  queuedAt: z.number(),
});
type PendingReply = Required<z.infer<typeof pendingReplySchema>>;
const pendingRepliesSchema = z.array(pendingReplySchema);
const replyReplayWindowMs = 24 * 60 * 60 * 1000;
const pendingReplyLimit = 128;

@Injectable()
export class OutreachDeliveryEventsService {
  constructor(
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort,
    @Inject(CRM_MAILBOX_REPOSITORY_PORT) private readonly mailboxes: CrmMailboxRepositoryPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    private readonly outreach: CrmMailboxOutreachService
  ) {}

  private key(scope: Scope, id: string) {
    return {
      tenantId: scope.tenantId,
      moduleId: "crm-mail",
      scope: JSON.stringify(["outreach-delivery", scope.workspaceId]),
      key: id,
    };
  }

  private replyKey(scope: Scope, messageId: string) {
    return {
      tenantId: scope.tenantId,
      moduleId: "crm-mail",
      scope: JSON.stringify(["outreach-reply", scope.workspaceId]),
      key: stableDigest(messageId.trim()),
    };
  }

  async bindReply(scope: Scope, messageId: string, providerId: string, tx: TransactionContext) {
    await this.lockPendingReplies(scope, tx);
    const key = this.replyKey(scope, messageId);
    const pending = await this.pendingReplies(scope, tx);
    await this.kv.set({ ...key, value: providerId }, tx);
    return pending.filter(({ reference }) => reference === key.key);
  }

  async resolveOrQueueReply(
    scope: Scope,
    messageId: string,
    reply: Pick<PendingReply, "mailboxId" | "inboundId">
  ) {
    return this.uow.withinTransaction(async (tx) => {
      await this.lockPendingReplies(scope, tx);
      const key = this.replyKey(scope, messageId);
      const mapping = await this.kv.get(key, tx);
      if (typeof mapping?.value === "string") {
        return mapping.value;
      }
      const pending = await this.pendingReplies(scope, tx);
      if (!pending.some(({ inboundId }) => inboundId === reply.inboundId)) {
        pending.push({ ...reply, reference: key.key, queuedAt: this.clock.now().getTime() });
        await this.kv.set(
          { ...this.pendingKey(scope), value: pending.slice(-pendingReplyLimit) },
          tx
        );
      }
      return undefined;
    });
  }

  async forgetPendingReply(scope: Scope, inboundId: string) {
    await this.uow.withinTransaction(async (tx) => {
      await this.lockPendingReplies(scope, tx);
      const pending = await this.pendingReplies(scope, tx);
      await this.kv.set(
        {
          ...this.pendingKey(scope),
          value: pending.filter((reply) => reply.inboundId !== inboundId),
        },
        tx
      );
    });
  }

  private pendingKey(scope: Scope) {
    return { ...this.replyKey(scope, ""), key: "pending" };
  }

  private lockPendingReplies(scope: Scope, tx: TransactionContext) {
    return this.mailboxes.lockDeliveryEvent(
      scope.tenantId,
      scope.workspaceId,
      "pending-replies",
      tx
    );
  }

  private async pendingReplies(scope: Scope, tx: TransactionContext): Promise<PendingReply[]> {
    const stored = await this.kv.get(this.pendingKey(scope), tx);
    const oldest = this.clock.now().getTime() - replyReplayWindowMs;
    return stored
      ? pendingRepliesSchema
          .parse(stored.value)
          .filter(({ queuedAt }) => queuedAt >= oldest)
          .map(({ reference, mailboxId, inboundId, queuedAt }) => ({
            reference,
            mailboxId,
            inboundId,
            queuedAt,
          }))
      : [];
  }

  async read(scope: Scope, id: string, tx: TransactionContext) {
    await this.mailboxes.lockDeliveryEvent(scope.tenantId, scope.workspaceId, id, tx);
    const stored = await this.kv.get(this.key(scope, id), tx);
    return stored ? statusSchema.parse(stored.value) : "SENT";
  }

  async record(
    scope: Scope,
    id: string,
    next: z.infer<typeof statusSchema>,
    at: Date,
    tx: TransactionContext
  ) {
    const current = await this.read(scope, id, tx);
    if (current === next || current === "FAILED") {
      return;
    }
    // A bounce can arrive after a delivery notification or before its delayed callback.
    await this.kv.set({ ...this.key(scope, id), value: next }, tx);
    await this.outreach.updateResendDelivery(scope, id, next, at, tx);
  }
}
