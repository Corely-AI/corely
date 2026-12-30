// Narrow application API for other modules; no controllers or adapters.
export { CustomerSupportAccessService } from "../application/support/customer-support-access.service";
export { CustomerSupportNotifications } from "../application/support-email/customer-support-notifications";
export { CustomerSupportUseCase } from "../application/support/customer-support.usecase";
export { SupportTicketsUseCase } from "../application/support/support-tickets.usecase";
export { SupportAttachmentsUseCase } from "../application/support/support-attachments.usecase";
export { SupportEmailInbox } from "../application/support-email/support-email-inbox";
export { CustomerSupportReviews } from "../application/support-email/customer-support-reviews";
export { SupportEmailReplies } from "../application/support-email/support-email-replies";
export {
  CustomerChannelConversations,
  type CustomerChannelPrincipal,
} from "../application/support/customer-channel-conversations";
