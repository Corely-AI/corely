import { Inject, Injectable } from "@nestjs/common";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import { UNIT_OF_WORK, type TransactionContext, type UnitOfWorkPort } from "@corely/kernel";
import { CrmMailEngagementSchema, type CrmMailEngagement } from "@corely/contracts";
import {
  CRM_MAILBOX_REPOSITORY_PORT,
  type CrmMailboxRepositoryPort,
} from "../ports/crm-mailbox-repository.port";

type Message = { tenantId: string; workspaceId: string; providerMessageId: string };
type EngagementEvent = { id: string; at: string } & (
  | { kind: "open" }
  | { kind: "click"; domain: string | null }
);

@Injectable()
export class OutreachEngagementService {
  constructor(
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(CRM_MAILBOX_REPOSITORY_PORT) private readonly mailboxes: CrmMailboxRepositoryPort
  ) {}

  private key(message: Message, key: string) {
    return {
      tenantId: message.tenantId,
      moduleId: "crm-mail",
      scope: JSON.stringify([
        "outreach-engagement",
        message.workspaceId,
        message.providerMessageId,
      ]),
      key,
    };
  }

  async read(message: Message, tx?: TransactionContext): Promise<CrmMailEngagement> {
    const stored = await this.kv.get(this.key(message, "summary"), tx);
    return stored
      ? CrmMailEngagementSchema.parse(stored.value)
      : { firstOpenedAt: null, openCount: 0, clickCount: 0, recentClicks: [] };
  }

  async record(message: Message, event: EngagementEvent) {
    await this.uow.withinTransaction(async (tx) => {
      await this.mailboxes.lockDeliveryEvent(
        message.tenantId,
        message.workspaceId,
        message.providerMessageId,
        tx
      );
      const eventKey = this.key(message, `event:${event.id}`);
      if (await this.kv.get(eventKey, tx)) {
        return;
      }

      const summary = await this.read(message, tx);
      if (event.kind === "open") {
        summary.openCount += 1;
        if (!summary.firstOpenedAt || event.at < summary.firstOpenedAt) {
          summary.firstOpenedAt = event.at;
        }
      } else {
        summary.clickCount += 1;
        summary.recentClicks = [
          ...summary.recentClicks,
          { clickedAt: event.at, domain: event.domain },
        ]
          .sort((a, b) => b.clickedAt.localeCompare(a.clickedAt))
          .slice(0, 10);
      }
      await this.kv.set({ ...this.key(message, "summary"), value: summary }, tx);
      await this.kv.set({ ...eventKey, value: true }, tx);
    });
  }
}
