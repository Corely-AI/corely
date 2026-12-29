import type { ActivityDto } from "@corely/contracts";
import type { ActivityEntity } from "../../domain/activity.entity";

export function toActivityDto(activity: ActivityEntity): ActivityDto {
  const sentFromDraft =
    !!activity.metadata?.crmOutreachMessageId && !!activity.metadata.crmOutreachDraftReceiptId;
  const base = {
    id: activity.id,
    tenantId: activity.tenantId,
    subject: sentFromDraft ? "Outbound email" : activity.subject,
    body: sentFromDraft ? null : activity.body,
    channelKey: activity.channelKey,
    direction: activity.direction,
    communicationStatus: activity.communicationStatus,
    messageDirection: activity.messageDirection,
    messageTo: sentFromDraft ? null : activity.messageTo,
    openUrl: activity.openUrl,
    leadId: activity.leadId,
    partyId: activity.partyId,
    dealId: activity.dealId,
    activityDate: activity.activityDate ? activity.activityDate.toISOString() : null,
    ownerId: activity.ownerId,
    recordSource: activity.recordSource,
    recordSourceDetails: activity.recordSourceDetails,
    to: sentFromDraft ? undefined : (activity.toRecipients ?? undefined),
    cc: sentFromDraft ? undefined : (activity.ccRecipients ?? undefined),
    participants: sentFromDraft ? undefined : (activity.participants ?? undefined),
    threadKey: activity.threadKey,
    externalThreadId: activity.externalThreadId,
    externalMessageId: activity.externalMessageId,
    providerKey: activity.providerKey,
    errorCode: activity.errorCode,
    errorMessage: activity.errorMessage,
    rawProviderPayload: activity.rawProviderPayload,
    attachments: activity.attachments ?? undefined,
    dueAt: activity.dueAt ? activity.dueAt.toISOString() : null,
    completedAt: activity.completedAt ? activity.completedAt.toISOString() : null,
    status: activity.status,
    outcome: activity.outcome,
    durationSeconds: activity.durationSeconds,
    location: activity.location,
    attendees: activity.attendees ?? undefined,
    metadata: sentFromDraft
      ? null
      : activity.metadata &&
        Object.fromEntries(
          Object.entries(activity.metadata).filter(([key]) => !key.startsWith("crmOutreach"))
        ),
    assignedToUserId: activity.assignedToUserId,
    createdByUserId: activity.createdByUserId,
    createdAt: activity.createdAt.toISOString(),
    updatedAt: activity.updatedAt.toISOString(),
  };

  if (activity.type === "COMMUNICATION") {
    return {
      ...base,
      type: "COMMUNICATION",
      channelKey: activity.channelKey ?? "email",
      direction: activity.direction ?? "OUTBOUND",
      communicationStatus: activity.communicationStatus ?? "LOGGED",
    };
  }

  return {
    ...base,
    type: activity.type,
  } as ActivityDto;
}
