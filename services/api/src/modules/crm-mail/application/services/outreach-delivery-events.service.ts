import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { CrmMailboxOutreachService } from "../../../crm";
import {
  CRM_MAILBOX_REPOSITORY_PORT,
  type CrmMailboxRepositoryPort,
} from "../ports/crm-mailbox-repository.port";

const statusSchema = z.enum(["DELIVERED", "FAILED"]);
type Scope = { tenantId: string; workspaceId: string };

@Injectable()
export class OutreachDeliveryEventsService {
  constructor(
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort,
    @Inject(CRM_MAILBOX_REPOSITORY_PORT) private readonly mailboxes: CrmMailboxRepositoryPort,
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
    await this.kv.set({ ...this.replyKey(scope, messageId), value: providerId }, tx);
  }

  async originalProviderId(scope: Scope, messageId: string) {
    const mapping = await this.kv.get(this.replyKey(scope, messageId));
    return typeof mapping?.value === "string" ? mapping.value : undefined;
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
