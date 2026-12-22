import type {
  CreateActivityInput,
  UpdateActivityInput,
  ListActivitiesOutput,
  GetTimelineOutput,
  ActivityDto,
  TimelineItem,
  CrmTimelineFilter,
} from "@corely/contracts";
import { apiClient } from "./api-client";
import { unwrapActivityResponse } from "./crm-api.utils";

export const crmActivitiesApi = {
  async createActivity(
    input: CreateActivityInput,
    options?: { idempotencyKey?: string }
  ): Promise<ActivityDto> {
    const response = await apiClient.post<unknown>("/crm/activities", input, {
      idempotencyKey: options?.idempotencyKey ?? input.idempotencyKey,
    });
    return unwrapActivityResponse(response);
  },

  async updateActivity(id: string, patch: Partial<UpdateActivityInput>): Promise<ActivityDto> {
    const response = await apiClient.patch<unknown>(`/crm/activities/${id}`, patch);
    return unwrapActivityResponse(response);
  },

  async completeActivity(id: string, completedAt?: string): Promise<ActivityDto> {
    const response = await apiClient.post<unknown>(`/crm/activities/${id}/complete`, {
      completedAt,
    });
    return unwrapActivityResponse(response);
  },

  async listActivities(params?: {
    partyId?: string;
    dealId?: string;
    type?: string;
    status?: string;
    channelKey?: string;
    direction?: string;
    communicationStatus?: string;
    activityDateFrom?: string;
    activityDateTo?: string;
    assignedToUserId?: string;
    cursor?: string;
    pageSize?: number;
  }): Promise<{ activities: ActivityDto[]; nextCursor?: string }> {
    const queryParams = new URLSearchParams();
    if (params?.partyId) {
      queryParams.append("partyId", params.partyId);
    }
    if (params?.dealId) {
      queryParams.append("dealId", params.dealId);
    }
    if (params?.type) {
      queryParams.append("type", params.type);
    }
    if (params?.status) {
      queryParams.append("status", params.status);
    }
    if (params?.channelKey) {
      queryParams.append("channelKey", params.channelKey);
    }
    if (params?.direction) {
      queryParams.append("direction", params.direction);
    }
    if (params?.communicationStatus) {
      queryParams.append("communicationStatus", params.communicationStatus);
    }
    if (params?.activityDateFrom) {
      queryParams.append("activityDateFrom", params.activityDateFrom);
    }
    if (params?.activityDateTo) {
      queryParams.append("activityDateTo", params.activityDateTo);
    }
    if (params?.assignedToUserId) {
      queryParams.append("assignedToUserId", params.assignedToUserId);
    }
    if (params?.cursor) {
      queryParams.append("cursor", params.cursor);
    }
    if (params?.pageSize) {
      queryParams.append("pageSize", params.pageSize.toString());
    }
    const queryString = queryParams.toString();
    const endpoint = queryString ? `/crm/activities?${queryString}` : "/crm/activities";

    const response = await apiClient.get<ListActivitiesOutput>(endpoint);
    return { activities: response.items, nextCursor: response.nextCursor ?? undefined };
  },

  async getTimeline(
    entityType: "party" | "deal" | "lead",
    entityId: string,
    params?: {
      cursor?: string;
      pageSize?: number;
      filter?: CrmTimelineFilter;
    }
  ): Promise<{ items: TimelineItem[]; nextCursor?: string }> {
    const queryParams = new URLSearchParams();
    if (params?.filter) {
      queryParams.set("filter", params.filter);
    }
    if (params?.cursor) {
      queryParams.append("cursor", params.cursor);
    }
    if (params?.pageSize) {
      queryParams.append("pageSize", params.pageSize.toString());
    }
    const queryString = queryParams.toString();
    const endpoint = queryString
      ? `/crm/timeline/${entityType}/${entityId}?${queryString}`
      : `/crm/timeline/${entityType}/${entityId}`;

    const response = await apiClient.get<GetTimelineOutput>(endpoint);
    return { items: response.items, nextCursor: response.nextCursor };
  },
};
