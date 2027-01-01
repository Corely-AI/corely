import { createCrudQueryKeys } from "@/shared/crud";

const notificationKeys = createCrudQueryKeys("notifications");
// Separate from "notifications" because older offline caches hold lists of another shape there.
const inboxKeys = createCrudQueryKeys("notification-inbox");
const broadcastKeys = createCrudQueryKeys("notification-broadcasts");

/** Without a status this matches every cached inbox list of the workspace. */
export const notificationListKey = (status?: "all" | "unread") =>
  inboxKeys.list(status ? { status } : undefined);

export const notificationUnreadCountKey = () => notificationKeys.options();

export const broadcastListKey = () => broadcastKeys.list();
