import type {
  ListNotificationBroadcastsResponse,
  NotificationBroadcast,
  ReviewNotificationBroadcastRequest,
  ReviewNotificationBroadcastResponse,
} from "@corely/contracts";
import { apiClient } from "./api-client";

const options = () => ({ correlationId: apiClient.generateCorrelationId() });

export const notificationBroadcastsApi = {
  review: (input: ReviewNotificationBroadcastRequest) =>
    apiClient.post<ReviewNotificationBroadcastResponse>(
      "/notifications/broadcasts/review",
      input,
      options()
    ),
  send: (id: string) =>
    apiClient.post<NotificationBroadcast>(
      `/notifications/broadcasts/${encodeURIComponent(id)}/send`,
      {},
      options()
    ),
  list: (page: number) =>
    apiClient.get<ListNotificationBroadcastsResponse>(
      `/notifications/broadcasts?page=${page}&pageSize=20`,
      options()
    ),
};
