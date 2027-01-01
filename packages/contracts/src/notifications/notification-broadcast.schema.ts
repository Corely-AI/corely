import { z } from "zod";
import { PageInfoSchema } from "../common/list.contract";

/** Write a notification to workspace members and read the send history. Owner and Admin by default. */
export const NOTIFICATION_BROADCAST_PERMISSION = "notifications.broadcast";

/** Notification type of a message written by a member. */
export const NOTIFICATION_BROADCAST_TYPE = "notifications.broadcast";

export const MAX_BROADCAST_TITLE_LENGTH = 80;
export const MAX_BROADCAST_BODY_LENGTH = 500;
/** Cap for a hand-picked list. Use the ALL audience to reach everyone. */
export const MAX_BROADCAST_SELECTED_RECIPIENTS = 500;

/** Semantic destinations. The server owns the route each one opens. */
export const NotificationBroadcastDestinationSchema = z.enum(["HOME", "APPS", "ACCOUNT"]);
export type NotificationBroadcastDestination = z.infer<
  typeof NotificationBroadcastDestinationSchema
>;

export const NotificationBroadcastAudienceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("ALL") }).strict(),
  z
    .object({
      kind: z.literal("SELECTED"),
      userIds: z
        .array(z.string().trim().min(1).max(120))
        .min(1)
        .max(MAX_BROADCAST_SELECTED_RECIPIENTS)
        .transform((ids) => [...new Set(ids)]),
    })
    .strict(),
]);
export type NotificationBroadcastAudience = z.infer<typeof NotificationBroadcastAudienceSchema>;

/** Stores the message and its exact recipients for confirmation. Nothing is sent yet. */
export const ReviewNotificationBroadcastRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(MAX_BROADCAST_TITLE_LENGTH),
    body: z.string().trim().min(1).max(MAX_BROADCAST_BODY_LENGTH),
    destination: NotificationBroadcastDestinationSchema.optional(),
    audience: NotificationBroadcastAudienceSchema,
  })
  .strict();
export type ReviewNotificationBroadcastRequest = z.infer<
  typeof ReviewNotificationBroadcastRequestSchema
>;

export const ReviewNotificationBroadcastResponseSchema = z.object({
  id: z.string(),
  recipientCount: z.number().int().positive(),
  expiresAt: z.string().datetime(),
});
export type ReviewNotificationBroadcastResponse = z.infer<
  typeof ReviewNotificationBroadcastResponseSchema
>;

export const NotificationBroadcastStatusSchema = z.enum(["SENDING", "DELIVERED"]);
export type NotificationBroadcastStatus = z.infer<typeof NotificationBroadcastStatusSchema>;

export const NotificationBroadcastSchema = z.object({
  id: z.string(),
  title: z.string(),
  audienceKind: z.enum(["ALL", "SELECTED"]),
  status: NotificationBroadcastStatusSchema,
  recipientCount: z.number().int().nonnegative(),
  deliveredCount: z.number().int().nonnegative(),
  sentAt: z.string().datetime(),
});
export type NotificationBroadcast = z.infer<typeof NotificationBroadcastSchema>;

export const ListNotificationBroadcastsRequestSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListNotificationBroadcastsRequest = z.infer<
  typeof ListNotificationBroadcastsRequestSchema
>;

export const ListNotificationBroadcastsResponseSchema = z.object({
  items: z.array(NotificationBroadcastSchema),
  pageInfo: PageInfoSchema,
});
export type ListNotificationBroadcastsResponse = z.infer<
  typeof ListNotificationBroadcastsResponseSchema
>;
