import { createHash } from "node:crypto";
import { ConflictException, type HttpException } from "@nestjs/common";
import type {
  SupportTicketHistoryEntry,
  SupportTicketListItem,
  SupportTicketMessage,
} from "@corely/contracts";
import { SupportTicketHistoryEntrySchema } from "@corely/contracts";
import type { SupportAuthorization } from "./support-access.service";
import {
  isSupportTicketOpen,
  responseTargetOf,
  supportTicketReference,
  type SupportMessage,
  type SupportTicket,
} from "../../domain/support-ticket.rules";
import type { SupportActivity } from "../ports/support-ticket-repository.port";

export const supportId = (parts: readonly unknown[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");

/** Only the requester adds files, and only while the ticket is open. */
export const canAttach = (ticket: SupportTicket, auth: SupportAuthorization) =>
  ticket.requesterUserId === auth.userId && auth.canSubmit && isSupportTicketOpen(ticket.status);

export function staleTicket(): HttpException {
  return new ConflictException({
    message: "The ticket changed. Reload it before trying again.",
    code: "Helpdesk:STALE_VERSION",
  });
}

/** `queue` fields are only added for agents; requesters never receive them. */
export function toTicketItem(
  ticket: SupportTicket,
  now: Date,
  forAgent: boolean
): SupportTicketListItem {
  return {
    id: ticket.id,
    reference: supportTicketReference(ticket.id),
    category: ticket.category,
    title: ticket.title,
    status: ticket.status,
    version: ticket.version,
    createdAt: ticket.createdAt.toISOString(),
    updatedAt: ticket.updatedAt.toISOString(),
    resolvedAt: ticket.resolvedAt?.toISOString() ?? null,
    ...(forAgent
      ? {
          queue: {
            priority: ticket.priority,
            requesterUserId: ticket.requesterUserId,
            assigneeUserId: ticket.assigneeUserId,
            responseTarget: responseTargetOf(ticket, now),
          },
        }
      : {}),
  };
}

export function toMessage(
  message: SupportMessage,
  ticket: SupportTicket,
  viewerUserId: string,
  forAgent: boolean
): SupportTicketMessage {
  return {
    id: message.id,
    visibility: message.visibility,
    body: message.body,
    author: message.authorUserId === ticket.requesterUserId ? "REQUESTER" : "SUPPORT",
    mine: message.authorUserId === viewerUserId,
    ...(forAgent ? { authorUserId: message.authorUserId } : {}),
    createdAt: message.createdAt.toISOString(),
  };
}

const historyTypes = new Set<string>(SupportTicketHistoryEntrySchema.shape.type.options);

export function toHistory(activity: SupportActivity[]): SupportTicketHistoryEntry[] {
  return activity
    .filter((entry) => historyTypes.has(entry.event))
    .map((entry) => ({
      id: entry.id,
      type: entry.event as SupportTicketHistoryEntry["type"],
      actorUserId: entry.actorUserId,
      createdAt: entry.createdAt.toISOString(),
      ...(entry.detail && Object.keys(entry.detail).length ? { detail: entry.detail } : {}),
    }));
}
