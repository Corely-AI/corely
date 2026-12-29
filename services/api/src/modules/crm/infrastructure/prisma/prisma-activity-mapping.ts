import { type Prisma } from "@prisma/client";
import { ActivityEntity } from "../../domain/activity.entity";
export type ActivityRow = {
  id: string;
  tenantId: string;
  type: "NOTE" | "TASK" | "CALL" | "MEETING" | "COMMUNICATION" | "SYSTEM_EVENT" | "EMAIL_DRAFT";
  subject: string;
  body: string | null;
  channelKey: string | null;
  direction: "INBOUND" | "OUTBOUND" | null;
  communicationStatus:
    | "LOGGED"
    | "DRAFT"
    | "QUEUED"
    | "SENT"
    | "DELIVERED"
    | "READ"
    | "FAILED"
    | null;
  activityDate: Date | null;
  ownerId: string | null;
  recordSource: "MANUAL" | "SYSTEM" | "INTEGRATION" | null;
  recordSourceDetails: Record<string, unknown> | null;
  toRecipients: unknown;
  ccRecipients: unknown;
  participants: unknown;
  threadKey: string | null;
  externalThreadId: string | null;
  externalMessageId: string | null;
  providerKey: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  rawProviderPayload: Record<string, unknown> | null;
  attachments: unknown;
  messageDirection: string | null;
  messageTo: string | null;
  openUrl: string | null;
  leadId: string | null;
  partyId: string | null;
  dealId: string | null;
  dueAt: Date | null;
  completedAt: Date | null;
  status: "OPEN" | "COMPLETED" | "CANCELED";
  assignedToUserId: string | null;
  createdByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
  outcome: string | null;
  durationSeconds: number | null;
  location: string | null;
  attendees: unknown;
  metadata: Record<string, unknown> | null;
};

const toStringArray = (value: unknown): string[] | null => {
  if (!Array.isArray(value)) {
    return null;
  }
  const items = value.filter((item): item is string => typeof item === "string");
  return items.length ? items : [];
};

const toRecordArray = (value: unknown): Array<Record<string, unknown>> | null => {
  if (!Array.isArray(value)) {
    return null;
  }
  const items = value.filter(
    (item): item is Record<string, unknown> => typeof item === "object" && item !== null
  );
  return items.length ? items : [];
};

export const toJsonInput = (value: unknown): Prisma.InputJsonValue | undefined => {
  if (value === null || value === undefined) {
    return undefined;
  }
  return value as Prisma.InputJsonValue;
};

export const toEntity = (row: ActivityRow): ActivityEntity => {
  const mappedType = row.type === "EMAIL_DRAFT" ? "COMMUNICATION" : row.type;
  return new ActivityEntity({
    id: row.id,
    tenantId: row.tenantId,
    type: mappedType,
    subject: row.subject,
    body: row.body,
    channelKey: row.channelKey ?? (row.type === "EMAIL_DRAFT" ? "email" : null),
    direction:
      row.direction ?? (row.messageDirection?.toLowerCase() === "inbound" ? "INBOUND" : "OUTBOUND"),
    communicationStatus:
      mappedType === "COMMUNICATION"
        ? (row.communicationStatus ?? "DRAFT")
        : row.communicationStatus,
    activityDate: row.activityDate ?? row.createdAt,
    ownerId: row.ownerId ?? row.assignedToUserId,
    recordSource: row.recordSource ?? "MANUAL",
    recordSourceDetails: row.recordSourceDetails,
    toRecipients: toStringArray(row.toRecipients),
    ccRecipients: toStringArray(row.ccRecipients),
    participants: toStringArray(row.participants),
    threadKey: row.threadKey,
    externalThreadId: row.externalThreadId,
    externalMessageId: row.externalMessageId,
    providerKey: row.providerKey,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    rawProviderPayload: row.rawProviderPayload,
    attachments: toRecordArray(row.attachments),
    messageDirection: row.messageDirection,
    messageTo: row.messageTo,
    openUrl: row.openUrl,
    leadId: row.leadId,
    partyId: row.partyId,
    dealId: row.dealId,
    dueAt: row.dueAt,
    completedAt: row.completedAt,
    status: row.status,
    assignedToUserId: row.assignedToUserId,
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    outcome: row.outcome,
    durationSeconds: row.durationSeconds,
    location: row.location,
    attendees: Array.isArray(row.attendees) ? row.attendees : null,
    metadata: row.metadata,
  });
};
