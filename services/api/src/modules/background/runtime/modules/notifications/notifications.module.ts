import { Module } from "@nestjs/common";
import { EmailSenderModule } from "../../../../../shared/email/email-sender.module";

import { NotificationIntentHandler } from "./handlers/notification-intent.handler";
import { NotificationEmitterService } from "./services/notification-emitter.service";

import { NotificationsModule as ApplicationNotificationsModule } from "../../../../notifications/public";

@Module({
  imports: [ApplicationNotificationsModule, EmailSenderModule],
  providers: [NotificationIntentHandler, NotificationEmitterService],
  exports: [EmailSenderModule, NotificationIntentHandler, NotificationEmitterService],
})
export class NotificationsModule {}
