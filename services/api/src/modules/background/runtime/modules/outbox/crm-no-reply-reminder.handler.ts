import { CrmNoReplyReminderEvent, CrmNoReplyReminderJobSchema } from "@corely/contracts";
import type { CrmNoReplyReminderService } from "../../../../crm";
import type { SyncCrmMailboxUseCase } from "../../../../crm-mail";
import type { PublishNotificationUseCase } from "../../../../notifications/public";
import type { EventHandler, OutboxEvent } from "./event-handler.interface";

export class CrmNoReplyReminderHandler implements EventHandler {
  readonly eventType = CrmNoReplyReminderEvent;

  constructor(
    private readonly reminders: CrmNoReplyReminderService,
    private readonly notifications: PublishNotificationUseCase,
    private readonly mailboxSync: SyncCrmMailboxUseCase
  ) {}

  async handle(event: OutboxEvent) {
    const job = CrmNoReplyReminderJobSchema.safeParse(event.payload);
    if (!event.tenantId || !job.success) {
      throw Object.assign(new Error("Invalid CRM no-reply reminder"), { permanent: true });
    }
    await this.reminders.deliver(
      event.tenantId,
      job.data,
      (reminder) => this.mailboxSync.refreshReminder(reminder),
      (notification, tx) => this.notifications.execute(notification, tx)
    );
  }
}
