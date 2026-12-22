import type { TransactionContext } from "@corely/kernel";
import type { CrmTimelineFilter } from "@corely/contracts";
import {
  type ActivityEntity,
  type ActivityStatus,
  type ActivityType,
  type CommunicationDirection,
  type CommunicationStatus,
} from "../../domain/activity.entity";

export type ListActivitiesFilters = {
  workspaceId?: string;
  recordAccess?: { deals: boolean; parties: boolean };
  pinned?: boolean;
  leadId?: string;
  partyId?: string;
  partyIds?: string[];
  dealId?: string;
  assignedToUserId?: string;
  status?: ActivityStatus;
  type?: ActivityType;
  channelKey?: string;
  direction?: CommunicationDirection;
  communicationStatus?: CommunicationStatus;
  activityDateFrom?: Date;
  activityDateTo?: Date;
};

export type ListActivitiesResult = {
  items: ActivityEntity[];
  nextCursor?: string | null;
};

export type TimelineItem = {
  id: string;
  type: "ACTIVITY" | "STAGE_TRANSITION" | "NOTE" | "MESSAGE";
  timestamp: Date;
  subject: string;
  body: string | null;
  actorUserId: string | null;
  channelKey?: string;
  direction?: string;
  status?: CommunicationStatus;
  to?: string;
  threadKey?: string;
  openUrl?: string;
  metadata?: Record<string, unknown>;
};

export type UpsertWebhookEventInput = {
  tenantId: string;
  providerKey: string;
  channelKey: string;
  externalMessageId: string;
  eventType: string;
  eventTimestamp: Date;
  payload: Record<string, unknown>;
  activityId?: string;
};

export type TimelineResult = {
  items: TimelineItem[];
  nextCursor?: string | null;
};

export interface ActivityRepoPort {
  dealBoardActivity(
    tenantId: string,
    dealIds: string[],
    canReadParties: boolean
  ): Promise<{ dealId: string; subject: string; dueAt: Date | null; lastAt: Date }[]>;
  lock(tenantId: string, activityId: string, tx: TransactionContext): Promise<void>;
  findById(
    tenantId: string,
    activityId: string,
    tx?: TransactionContext
  ): Promise<ActivityEntity | null>;
  list(
    tenantId: string,
    filters: ListActivitiesFilters,
    pageSize?: number,
    cursor?: string
  ): Promise<ListActivitiesResult>;
  create(tenantId: string, activity: ActivityEntity, tx?: TransactionContext): Promise<void>;
  update(tenantId: string, activity: ActivityEntity, tx?: TransactionContext): Promise<void>;
  getTimeline(
    tenantId: string,
    entityType: "lead" | "party" | "deal",
    entityId: string,
    pageSize?: number,
    cursor?: string,
    includeRelatedDeals?: boolean,
    includePartyRecords?: boolean,
    filter?: CrmTimelineFilter,
    partyIds?: string[],
    workspaceId?: string
  ): Promise<TimelineResult>;
  lastCommunicationWebhookAt(
    tenantId: string,
    providerKey: string,
    externalMessageId: string,
    tx: TransactionContext
  ): Promise<Date | null>;
  findCommunicationByExternalMessageId(
    tenantId: string,
    providerKey: string,
    externalMessageId: string,
    tx?: TransactionContext
  ): Promise<ActivityEntity | null>;
  findCommunicationByExternalThreadId(
    tenantId: string,
    providerKey: string,
    externalThreadId: string
  ): Promise<ActivityEntity | null>;
  findLatestOutboundCommunicationByRecipient(
    tenantId: string,
    providerKey: string,
    recipientEmail: string
  ): Promise<ActivityEntity | null>;
  upsertWebhookEvent(input: UpsertWebhookEventInput, tx?: TransactionContext): Promise<boolean>;
}

export const ACTIVITY_REPO_PORT = "crm/activity-repository";
