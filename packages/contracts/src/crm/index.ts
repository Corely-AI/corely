// Core types
export * from "./party.types";
export * from "./deal.types";
export * from "./deal-board-signals.schema";
export * from "./deal-board-guidance.schema";
export * from "./activity.types";
export * from "./pipeline.types";
export * from "./channel.types";
export * from "./lead.types";
export * from "./account.types";
export * from "./create-lead.schema";
export * from "./convert-lead.schema";

// Party operations
export * from "./identity-merge.schema";
export * from "./import.schema";
export * from "./record-kind.schema";
export * from "./search.schema";
export * from "./custom-fields.schema";
export * from "./export.schema";
// TODO: Add party operation schemas (create-party, update-party, list-parties, etc.)

// Deal operations
export * from "./deal-table.schema";
export * from "./create-deal.schema";
export * from "./update-deal.schema";
export * from "./sequence.types";
export * from "./set-account-custom-attributes.schema";
export * from "./move-deal-stage.schema";
export * from "./mark-deal-won.schema";
export * from "./mark-deal-lost.schema";
export * from "./list-deals.schema";
export * from "./get-deal.schema";

// Activity operations
export * from "./note-attachments.schema";
export * from "./create-activity.schema";
export * from "./complete-activity.schema";
export * from "./get-timeline.schema";
export * from "./update-activity.schema";
export * from "./list-activities.schema";
export * from "./log-message.schema";
export * from "./communications.schema";
export * from "./mailboxes.schema";
export * from "./mailbox-policy.schema";
export * from "./mail-delivery.schema";
export * from "./no-reply-reminder.schema";
export * from "./audience.schema";
export * from "./mail-batch.schema";
export * from "./calendar.schema";
export * from "./operational-report.schema";
export * from "./follow-up-rule.schema";
export * from "./channel-templates.schema";
export * from "./ai-crm.schema";

// AI Proposals
export * from "./ai-proposals/party-proposal.types";
export * from "./ai-proposals/deal-proposal.types";
export * from "./ai-proposals/activity-proposal.types";
