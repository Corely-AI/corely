import { z } from "zod";
import { KnowledgeCitationSchema } from "../knowledge/procedure.schema";
import { IssuePrioritySchema } from "./issue.types";

/**
 * Corely Helpdesk (HELP-01..04): one internal IT support queue stored by the Issues owner.
 * Support tickets are workspace-scoped Issue rows with a support category. They are not Tasks,
 * not operational Requests and not customer service requests.
 */
export const HELPDESK_APP_ID = "helpdesk";

export const HelpdeskPermissions = {
  /** Read tickets the signed-in user submitted, with requester-visible replies only. */
  ownRead: "helpdesk.own.read",
  /** Submit a ticket and reply to or reopen an own ticket. */
  ownSubmit: "helpdesk.own.submit",
  /** Work the shared queue: read every ticket, internal notes, assign, reply and resolve. */
  queueManage: "helpdesk.queue.manage",
} as const;
export type HelpdeskPermission = (typeof HelpdeskPermissions)[keyof typeof HelpdeskPermissions];

/** The single initial support function is IT; these are its intake categories. */
export const SupportTicketCategorySchema = z.enum([
  "ACCESS",
  "HARDWARE",
  "SOFTWARE",
  "NETWORK",
  "OTHER",
]);
export type SupportTicketCategory = z.infer<typeof SupportTicketCategorySchema>;

/** The small helpdesk lifecycle. It is a subset of the Issues statuses (no TRIAGED). */
export const SupportTicketStatusSchema = z.enum([
  "NEW",
  "IN_PROGRESS",
  "WAITING",
  "RESOLVED",
  "CLOSED",
  "REOPENED",
]);
export type SupportTicketStatus = z.infer<typeof SupportTicketStatusSchema>;

/** REPLY is visible to the requester. INTERNAL is visible to support agents only. */
export const SupportMessageVisibilitySchema = z.enum(["REPLY", "INTERNAL"]);
export type SupportMessageVisibility = z.infer<typeof SupportMessageVisibilitySchema>;

export const SupportIdempotencyKeySchema = z.string().regex(/^[\w-]{8,160}$/);
const version = z.number().int().nonnegative();
const instant = z.string().datetime();

export const SUPPORT_TICKET_MAX_ATTACHMENTS = 5;
export const SUPPORT_TICKET_MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const SupportAttachmentMediaTypeSchema = z.enum(["image/png", "image/jpeg"]);
export type SupportAttachmentMediaType = z.infer<typeof SupportAttachmentMediaTypeSchema>;

export const SubmitSupportTicketSchema = z
  .object({
    category: SupportTicketCategorySchema,
    title: z.string().trim().min(3).max(160),
    description: z.string().trim().min(1).max(4000),
    idempotencyKey: SupportIdempotencyKeySchema,
  })
  .strict();
export type SubmitSupportTicket = z.infer<typeof SubmitSupportTicketSchema>;

/**
 * One image for a submitted ticket. The bytes travel with the request and are stored privately
 * for that ticket; a client can never reference an existing document by id.
 */
export const AddSupportAttachmentSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    mediaType: SupportAttachmentMediaTypeSchema,
    base64: z
      .string()
      .min(4)
      .max(Math.ceil(SUPPORT_TICKET_MAX_ATTACHMENT_BYTES / 3) * 4),
    idempotencyKey: SupportIdempotencyKeySchema,
  })
  .strict();
export type AddSupportAttachment = z.infer<typeof AddSupportAttachmentSchema>;

/** Short-lived link issued after the caller's access to the ticket was checked. */
export const SupportAttachmentDownloadSchema = z.object({ url: z.string().url() }).strict();

/**
 * One response-target clock per ticket. It measures elapsed time between `startedAt` (submission
 * or the latest reopen) and the first requester-visible support reply or resolution. Instants
 * are UTC; the clock never pauses.
 */
export const SupportResponseTargetStateSchema = z.enum(["PENDING", "OVERDUE", "MET", "MISSED"]);
export const SupportResponseTargetSchema = z
  .object({
    startedAt: instant,
    dueAt: instant,
    respondedAt: instant.nullable(),
    state: SupportResponseTargetStateSchema,
  })
  .strict();
export type SupportResponseTarget = z.infer<typeof SupportResponseTargetSchema>;

/** Requester-safe ticket. Never carries assignee, priority, internal notes or targets. */
export const SupportTicketSummarySchema = z
  .object({
    id: z.string(),
    reference: z.string(),
    category: SupportTicketCategorySchema,
    title: z.string(),
    status: SupportTicketStatusSchema,
    version,
    createdAt: instant,
    updatedAt: instant,
    resolvedAt: instant.nullable(),
  })
  .strict();
export type SupportTicketSummary = z.infer<typeof SupportTicketSummarySchema>;

/** Fields added for agents holding `helpdesk.queue.manage`. */
export const SupportTicketQueueFieldsSchema = z
  .object({
    priority: IssuePrioritySchema,
    requesterUserId: z.string().nullable(),
    assigneeUserId: z.string().nullable(),
    responseTarget: SupportResponseTargetSchema.nullable(),
  })
  .strict();
export const SupportTicketListItemSchema = SupportTicketSummarySchema.extend({
  queue: SupportTicketQueueFieldsSchema.optional(),
}).strict();
export type SupportTicketListItem = z.infer<typeof SupportTicketListItemSchema>;

export const SupportTicketListQuerySchema = z
  .object({
    view: z.enum(["mine", "queue"]).default("mine"),
    status: SupportTicketStatusSchema.optional(),
    open: z.enum(["true", "false"]).optional(),
    category: SupportTicketCategorySchema.optional(),
    priority: IssuePrioritySchema.optional(),
    /** `me`, `unassigned` or a user id. Queue view only. */
    assignee: z.string().min(1).max(160).optional(),
    overdue: z.enum(["true"]).optional(),
    /** Matches ticket title and description only, never messages or internal notes. */
    q: z.string().trim().min(1).max(120).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
export type SupportTicketListQuery = z.infer<typeof SupportTicketListQuerySchema>;

export const SupportTicketListSchema = z
  .object({
    items: z.array(SupportTicketListItemSchema),
    total: z.number().int().nonnegative(),
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
    canSubmit: z.boolean(),
    canManage: z.boolean(),
  })
  .strict();
export type SupportTicketList = z.infer<typeof SupportTicketListSchema>;

export const SupportTicketMessageSchema = z
  .object({
    id: z.string(),
    visibility: SupportMessageVisibilitySchema,
    body: z.string(),
    author: z.enum(["REQUESTER", "SUPPORT"]),
    mine: z.boolean(),
    /** Present for agents only. */
    authorUserId: z.string().optional(),
    createdAt: instant,
  })
  .strict();
export type SupportTicketMessage = z.infer<typeof SupportTicketMessageSchema>;

export const SupportTicketAttachmentSchema = z
  .object({
    id: z.string(),
    mimeType: z.string(),
    sizeBytes: z.number().int().nonnegative(),
  })
  .strict();
export type SupportTicketAttachment = z.infer<typeof SupportTicketAttachmentSchema>;

export const SupportTicketHistoryEntrySchema = z
  .object({
    id: z.string(),
    type: z.enum([
      "CREATED",
      "STATUS_CHANGED",
      "ASSIGNED",
      "PRIORITY_CHANGED",
      "REPLIED",
      "NOTE_ADDED",
      "LINK_ADDED",
      "LINK_REMOVED",
    ]),
    actorUserId: z.string().nullable(),
    createdAt: instant,
    detail: z.record(z.string()).optional(),
  })
  .strict();
export type SupportTicketHistoryEntry = z.infer<typeof SupportTicketHistoryEntrySchema>;

/** References to records owned elsewhere. Only the id is stored; nothing is copied. */
export const SupportTicketLinkKindSchema = z.enum(["task", "request"]);
export const SupportTicketLinkInputSchema = z
  .object({
    kind: SupportTicketLinkKindSchema,
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/),
  })
  .strict();
export type SupportTicketLinkInput = z.infer<typeof SupportTicketLinkInputSchema>;
export const SupportTicketLinkSchema = z.discriminatedUnion("status", [
  SupportTicketLinkInputSchema.extend({
    status: z.literal("available"),
    linkId: z.string().min(1).optional(),
  }).strict(),
  z
    .object({
      kind: SupportTicketLinkKindSchema,
      status: z.literal("unavailable"),
      linkId: z.string().min(1).optional(),
    })
    .strict(),
]);
export type SupportTicketLink = z.infer<typeof SupportTicketLinkSchema>;
export const SUPPORT_TICKET_MAX_LINKS = 10;
export const SUPPORT_MESSAGE_MAX_LENGTH = 4000;
export const SUPPORT_MESSAGE_MAX_DRAFT_SOURCES = 20;

export const SupportTicketDetailSchema = z
  .object({
    ticket: SupportTicketListItemSchema.extend({ description: z.string() }).strict(),
    viewer: z.enum(["REQUESTER", "SUPPORT"]),
    canReply: z.boolean(),
    canReopen: z.boolean(),
    messages: z.array(SupportTicketMessageSchema),
    attachments: z.array(SupportTicketAttachmentSchema),
    /** The requester may add images while the ticket is open and below the limit. */
    canAttach: z.boolean(),
    /** Agents only. Requesters receive empty arrays. */
    history: z.array(SupportTicketHistoryEntrySchema),
    links: z.array(SupportTicketLinkSchema),
  })
  .strict();
export type SupportTicketDetail = z.infer<typeof SupportTicketDetailSchema>;

export const PostSupportMessageSchema = z
  .object({
    visibility: SupportMessageVisibilitySchema,
    body: z.string().trim().min(1).max(SUPPORT_MESSAGE_MAX_LENGTH),
    idempotencyKey: SupportIdempotencyKeySchema,
    /**
     * Set when the reply started from an assistant draft. Recorded in the audit trail so
     * reviews can count drafts that were kept or corrected, not chatbot volume.
     */
    draftOutcome: z.enum(["USED", "EDITED"]).optional(),
    draftSources: z
      .array(KnowledgeCitationSchema.pick({ id: true, version: true }).strict())
      .min(1)
      .max(SUPPORT_MESSAGE_MAX_DRAFT_SOURCES)
      .optional(),
  })
  .strict();
export type PostSupportMessage = z.infer<typeof PostSupportMessageSchema>;

export const SupportTicketCommandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("assign"), version, assigneeUserId: z.string().min(1).nullable() }),
  z.object({ action: z.literal("priority"), version, priority: IssuePrioritySchema }),
  z.object({ action: z.literal("status"), version, status: SupportTicketStatusSchema }),
]);
export type SupportTicketCommand = z.infer<typeof SupportTicketCommandSchema>;

export const SUPPORT_RESPONSE_TARGET_DEFAULT_HOURS = 24;
export const SupportSettingsSchema = z
  .object({ responseTargetHours: z.number().int().min(1).max(720) })
  .strict();
export type SupportSettings = z.infer<typeof SupportSettingsSchema>;

export const SupportReportQuerySchema = z
  .object({ from: z.string().date(), to: z.string().date() })
  .strict();
export const SUPPORT_REPORT_MAX_DAYS = 366;
export const SUPPORT_REPORT_MAX_TICKETS = 10_000;

export function supportReportDays(from: string, to: string): number {
  return (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000 + 1;
}
export const SupportReportSchema = z
  .object({
    from: z.string().date(),
    to: z.string().date(),
    generatedAt: instant,
    responseTargetHours: z.number().int().positive(),
    /** Tickets submitted in the period. */
    opened: z.number().int().nonnegative(),
    openedByCategory: z.record(SupportTicketCategorySchema, z.number().int().nonnegative()),
    /** Tickets resolved in the period, whenever they were submitted. */
    resolved: z.number().int().nonnegative(),
    /** Of the tickets submitted in the period, by their current response clock. */
    respondedWithinTarget: z.number().int().nonnegative(),
    respondedAfterTarget: z.number().int().nonnegative(),
    awaitingWithinTarget: z.number().int().nonnegative(),
    awaitingOverdue: z.number().int().nonnegative(),
    medianFirstResponseMinutes: z.number().int().nonnegative().nullable(),
    /** Snapshot at `generatedAt`, independent of the period. */
    openNow: z.number().int().nonnegative(),
    overdueNow: z.number().int().nonnegative(),
    unassignedNow: z.number().int().nonnegative(),
  })
  .strict();
export type SupportReport = z.infer<typeof SupportReportSchema>;

export const SupportResponseDueEvent = "helpdesk.ticket.response-due";
export const SupportResponseDuePayloadSchema = z
  .object({ workspaceId: z.string().min(1), ticketId: z.string().min(1), clockStartedAt: instant })
  .strict();
export type SupportResponseDuePayload = z.infer<typeof SupportResponseDuePayloadSchema>;

export const SupportAttachmentCleanupEvent = "helpdesk.ticket.attachment-cleanup";
export const SupportAttachmentCleanupPayloadSchema = z
  .object({
    workspaceId: z.string().min(1),
    ticketId: z.string().regex(/^[a-f0-9]{64}$/),
    attemptId: z.string().uuid(),
    kind: z.literal("CUSTOMER").optional(),
  })
  .strict();

export const SupportNotificationTypes = {
  reply: "helpdesk.ticket.reply",
  requesterReply: "helpdesk.ticket.requester-reply",
  assigned: "helpdesk.ticket.assigned",
  status: "helpdesk.ticket.status",
  responseDue: "helpdesk.ticket.response-due",
} as const;

/**
 * HELP-04: a reviewable reply draft built only from published Knowledge procedures both the
 * agent and the requester may read. The text quotes its sources verbatim; nothing is sent.
 */
export const SupportReplyDraftSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("drafted"),
      checkedAt: instant,
      suggestedCategory: SupportTicketCategorySchema.nullable(),
      citations: z.array(KnowledgeCitationSchema).min(1).max(3),
    })
    .strict(),
  /** No permitted published procedure supports an answer: an authorized human must reply. */
  z.object({ status: z.literal("insufficient") }).strict(),
  z.object({ status: z.literal("source-changed") }).strict(),
  z.object({ status: z.literal("unavailable") }).strict(),
]);
export type SupportReplyDraft = z.infer<typeof SupportReplyDraftSchema>;
