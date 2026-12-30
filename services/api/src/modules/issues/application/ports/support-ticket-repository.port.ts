import type {
  IssuePriority,
  SupportMessageVisibility,
  SupportTicketCategory,
  SupportTicketStatus,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import type { SupportMessage, SupportTicket } from "../../domain/support-ticket.rules";

export type SupportScope = { tenantId: string; workspaceId: string };

/** An omitted kind always addresses legacy IT tickets, including pre-migration records. */
export type SupportQueueScope = SupportScope & { kind?: "CUSTOMER" };

export type SupportTicketFilters = {
  requesterUserId?: string;
  status?: SupportTicketStatus;
  open?: boolean;
  category?: SupportTicketCategory;
  priority?: IssuePriority;
  assigneeUserId?: string | null;
  /** Awaiting a first response past the due instant. */
  overdueAt?: Date;
  q?: string;
};

export type SupportTicketPatch = Partial<
  Pick<
    SupportTicket,
    | "status"
    | "priority"
    | "assigneeUserId"
    | "clockStartedAt"
    | "responseDueAt"
    | "respondedAt"
    | "resolvedAt"
  >
> & { updatedAt: Date; resolvedByUserId?: string | null; closedAt?: Date | null };

export type SupportActivity = {
  id: string;
  event: string;
  actorUserId: string | null;
  createdAt: Date;
  detail?: Record<string, string>;
};

export type SupportReportRow = {
  category: SupportTicketCategory;
  clockStartedAt: Date | null;
  responseDueAt: Date | null;
  respondedAt: Date | null;
};

export interface SupportTicketRepositoryPort {
  /** Inserts once per id. Returns false when the ticket already existed (idempotent replay). */
  insert(ticket: SupportTicket, tx: TransactionContext): Promise<boolean>;
  find(
    scope: SupportQueueScope,
    id: string,
    tx?: TransactionContext
  ): Promise<SupportTicket | null>;
  list(
    scope: SupportQueueScope,
    filters: SupportTicketFilters,
    page: { page: number; pageSize: number }
  ): Promise<{ items: SupportTicket[]; total: number }>;
  /** Stable seek cursor over open customer conversation tickets. */
  scanOpenCustomerEmailIds(
    scope: SupportScope,
    cursor: string | undefined,
    take: number,
    tx: TransactionContext,
    includeDigitalChannels?: boolean
  ): Promise<string[]>;
  /** Like `find`, holding the row until the transaction ends so limits can be checked safely. */
  findForUpdate(
    scope: SupportQueueScope,
    id: string,
    tx: TransactionContext
  ): Promise<SupportTicket | null>;
  /**
   * Applies the patch and increments the version. With `expectedVersion` the write only happens
   * when the stored version still matches; false means a concurrent change won.
   */
  update(
    scope: SupportQueueScope,
    id: string,
    expectedVersion: number | null,
    patch: SupportTicketPatch,
    tx: TransactionContext
  ): Promise<boolean>;
  /** Inserts once per id. Returns false on replay. */
  insertMessage(
    scope: SupportQueueScope,
    message: SupportMessage,
    tx: TransactionContext
  ): Promise<boolean>;
  listMessages(
    scope: SupportQueueScope,
    ticketId: string,
    visibility?: SupportMessageVisibility
  ): Promise<SupportMessage[]>;
  addActivity(
    scope: SupportQueueScope,
    ticketId: string,
    activity: SupportActivity,
    tx: TransactionContext
  ): Promise<void>;
  /**
   * Inserts the activity once per id and returns false when it already existed. Used as a
   * transactional claim, so a rolled-back transaction releases it.
   */
  claimActivity(
    scope: SupportQueueScope,
    ticketId: string,
    activity: SupportActivity,
    tx: TransactionContext
  ): Promise<boolean>;
  listActivity(scope: SupportQueueScope, ticketId: string): Promise<SupportActivity[]>;
  /** Fetches one row beyond the report limit so callers can detect an overflow. */
  createdBetween(scope: SupportQueueScope, from: Date, to: Date): Promise<SupportReportRow[]>;
  countResolvedBetween(scope: SupportQueueScope, from: Date, to: Date): Promise<number>;
  countOpen(
    scope: SupportQueueScope,
    filter?: { unassigned?: boolean; overdueAt?: Date }
  ): Promise<number>;
}

export const SUPPORT_TICKET_REPOSITORY = "issues/support-ticket-repository";

/** Reads a record owned by another module to decide whether a link may be shown. */
export interface SupportLinkReader {
  canRead(
    id: string,
    ctx: { tenantId: string; workspaceId: string; userId: string }
  ): Promise<boolean>;
}
export type SupportLinkReaders = Partial<Record<"task" | "request", SupportLinkReader>>;
export const SUPPORT_LINK_READERS = "issues/support-link-readers";

/** Publishes an in-app notification intent; deduplicated by the intent's dedupe key. */
export interface SupportNotifierPort {
  publish(intent: unknown, tx: TransactionContext): Promise<void>;
}
export const SUPPORT_NOTIFIER = "issues/support-notifier";
