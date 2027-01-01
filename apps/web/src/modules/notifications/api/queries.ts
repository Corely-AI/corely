import { createCrudQueryKeys } from "@/shared/crud";

const notificationKeys = createCrudQueryKeys("notifications");
const broadcastKeys = createCrudQueryKeys("notification-broadcasts");

/** Without a status this matches every cached inbox list of the workspace. */
export const notificationListKey = (status?: "all" | "unread") =>
  notificationKeys.list(status ? { status } : undefined);

export const notificationUnreadCountKey = () => notificationKeys.options();

export const broadcastListKey = () => broadcastKeys.list();
