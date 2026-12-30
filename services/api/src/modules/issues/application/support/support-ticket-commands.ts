import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import { SupportNotificationTypes, type SupportTicketCommand } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import {
  canRequesterReopen,
  canTransitionSupportStatus,
  responseDueAt,
  type SupportTicket,
} from "../../domain/support-ticket.rules";
import type { SupportTicketPatch } from "../ports/support-ticket-repository.port";
import type { SupportAuthorization } from "./support-access.service";

/** `requester` notices go to the ticket's requester; `queue` notices need queue access. */
export type SupportNotice = {
  userId: string;
  audience: "requester" | "queue";
  type: string;
  title: string;
};

export interface PlanDeps {
  canWorkQueue(userId: string, tx: TransactionContext): Promise<boolean>;
  responseTargetHours(tx: TransactionContext): Promise<number>;
}

/**
 * Decides what a ticket command changes, who may make it and who is told. Returns null when the
 * command asks for the state the ticket already has.
 */
export async function planTicketCommand(
  input: SupportTicketCommand,
  ticket: SupportTicket,
  auth: SupportAuthorization,
  asAgent: boolean,
  now: Date,
  tx: TransactionContext,
  deps: PlanDeps
): Promise<{
  patch: SupportTicketPatch;
  event: "ASSIGNED" | "PRIORITY_CHANGED" | "STATUS_CHANGED";
  detail: Record<string, string>;
  notify?: SupportNotice;
} | null> {
  if (input.action !== "status" && !asAgent) {
    throw new ForbiddenException("Support queue permission required");
  }
  if (input.action === "assign") {
    if (input.assigneeUserId === ticket.assigneeUserId) {
      return null;
    }
    if (input.assigneeUserId && !(await deps.canWorkQueue(input.assigneeUserId, tx))) {
      throw new BadRequestException("This person cannot work the support queue");
    }
    return {
      patch: { assigneeUserId: input.assigneeUserId, updatedAt: now },
      event: "ASSIGNED",
      detail: { assigneeUserId: input.assigneeUserId ?? "" },
      notify: input.assigneeUserId
        ? {
            userId: input.assigneeUserId,
            audience: "queue",
            type: SupportNotificationTypes.assigned,
            title: "A support ticket was assigned to you",
          }
        : undefined,
    };
  }
  if (input.action === "priority") {
    return input.priority === ticket.priority
      ? null
      : {
          patch: { priority: input.priority, updatedAt: now },
          event: "PRIORITY_CHANGED",
          detail: { from: ticket.priority, to: input.priority },
        };
  }
  if (input.status === ticket.status) {
    return null;
  }
  const requesterReopen =
    input.status === "REOPENED" &&
    ticket.requesterUserId === auth.userId &&
    auth.canSubmit &&
    canRequesterReopen(ticket.status);
  if (!asAgent && !requesterReopen) {
    throw new ForbiddenException("Support queue permission required");
  }
  if (!canTransitionSupportStatus(ticket.status, input.status)) {
    throw new ConflictException({
      message: `A ${ticket.status} ticket cannot become ${input.status}`,
      code: "Helpdesk:INVALID_STATUS_TRANSITION",
    });
  }
  const patch: SupportTicketPatch = { status: input.status, updatedAt: now };
  let notify: SupportNotice | undefined;
  if (input.status === "RESOLVED") {
    patch.resolvedAt = now;
    patch.resolvedByUserId = auth.userId;
    // IT resolution ends its legacy clock. A customer clock records actual replies only.
    if (!ticket.customer) {
      patch.respondedAt = ticket.respondedAt ?? now;
    }
    if (ticket.requesterUserId) {
      notify = {
        userId: ticket.requesterUserId,
        audience: "requester",
        type: SupportNotificationTypes.status,
        title: "Your support ticket was resolved",
      };
    }
  } else if (input.status === "CLOSED") {
    patch.closedAt = now;
  } else if (input.status === "REOPENED") {
    const { responseTargetHours } = { responseTargetHours: await deps.responseTargetHours(tx) };
    Object.assign(patch, {
      resolvedAt: null,
      resolvedByUserId: null,
      closedAt: null,
      clockStartedAt: now,
      responseDueAt: responseDueAt(now, responseTargetHours),
      respondedAt: null,
    } satisfies Partial<SupportTicketPatch>);
    if (ticket.assigneeUserId) {
      notify = {
        userId: ticket.assigneeUserId,
        // The assignee must still work the queue; following one's own tickets is not enough.
        audience: "queue",
        type: SupportNotificationTypes.status,
        title: "A support ticket assigned to you was reopened",
      };
    }
  }
  return {
    patch,
    event: "STATUS_CHANGED",
    detail: { from: ticket.status, to: input.status },
    notify,
  };
}
