import type {
  CustomerSupportChannel,
  CustomerSupportTicketContact,
  IssuePriority,
  SupportMessageVisibility,
  SupportResponseTarget,
  SupportTicketCategory,
  SupportTicketStatus,
} from "@corely/contracts";

export type SupportTicket = {
  id: string;
  tenantId: string;
  workspaceId: string;
  category: SupportTicketCategory;
  customer?: { contact: CustomerSupportTicketContact; channel: CustomerSupportChannel };
  title: string;
  description: string;
  status: SupportTicketStatus;
  priority: IssuePriority;
  version: number;
  requesterUserId: string | null;
  assigneeUserId: string | null;
  clockStartedAt: Date | null;
  responseDueAt: Date | null;
  respondedAt: Date | null;
  resolvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type SupportMessage = {
  id: string;
  ticketId: string;
  visibility: SupportMessageVisibility;
  body: string;
  authorUserId: string;
  createdAt: Date;
};

/**
 * The helpdesk lifecycle. It keeps the Issues statuses but drops TRIAGED and lets an agent
 * resolve a new ticket directly, because many IT questions are answered in one reply.
 */
export const SUPPORT_STATUS_TRANSITIONS: Record<
  SupportTicketStatus,
  readonly SupportTicketStatus[]
> = {
  NEW: ["IN_PROGRESS", "WAITING", "RESOLVED"],
  IN_PROGRESS: ["WAITING", "RESOLVED"],
  WAITING: ["IN_PROGRESS", "RESOLVED"],
  RESOLVED: ["CLOSED", "REOPENED"],
  CLOSED: ["REOPENED"],
  REOPENED: ["IN_PROGRESS", "WAITING", "RESOLVED"],
};

export const canTransitionSupportStatus = (from: SupportTicketStatus, to: SupportTicketStatus) =>
  SUPPORT_STATUS_TRANSITIONS[from].includes(to);

export const isSupportTicketOpen = (status: SupportTicketStatus) =>
  status !== "RESOLVED" && status !== "CLOSED";

/** A requester may only reopen their own resolved or closed ticket. */
export const canRequesterReopen = (status: SupportTicketStatus) => !isSupportTicketOpen(status);

export const supportTicketReference = (id: string) => `HD-${id.slice(0, 8).toUpperCase()}`;

const HOUR_MS = 60 * 60 * 1000;

/** Elapsed-time target on UTC instants. No business calendar and no pause. */
export const responseDueAt = (startedAt: Date, targetHours: number) =>
  new Date(startedAt.getTime() + targetHours * HOUR_MS);

export function responseTargetOf(
  ticket: Pick<SupportTicket, "clockStartedAt" | "responseDueAt" | "respondedAt">,
  now: Date
): SupportResponseTarget | null {
  const { clockStartedAt, responseDueAt: dueAt, respondedAt } = ticket;
  if (!clockStartedAt || !dueAt) {
    return null;
  }
  const state = respondedAt
    ? respondedAt.getTime() <= dueAt.getTime()
      ? "MET"
      : "MISSED"
    : now.getTime() > dueAt.getTime()
      ? "OVERDUE"
      : "PENDING";
  return {
    startedAt: clockStartedAt.toISOString(),
    dueAt: dueAt.toISOString(),
    respondedAt: respondedAt?.toISOString() ?? null,
    state,
  };
}

/** Median of whole minutes between clock start and first response; null without responses. */
export function medianResponseMinutes(
  rows: ReadonlyArray<{ clockStartedAt: Date | null; respondedAt: Date | null }>
): number | null {
  const minutes = rows
    .flatMap((row) =>
      row.clockStartedAt && row.respondedAt
        ? [Math.max(0, row.respondedAt.getTime() - row.clockStartedAt.getTime()) / 60000]
        : []
    )
    .sort((a, b) => a - b);
  if (!minutes.length) {
    return null;
  }
  const middle = Math.floor(minutes.length / 2);
  const median = minutes.length % 2 ? minutes[middle] : (minutes[middle - 1] + minutes[middle]) / 2;
  return Math.round(median);
}
