/** How long a reviewed recipient list stays valid before it must be reviewed again. */
export const BROADCAST_REVIEW_TTL_MS = 15 * 60 * 1000;

const DESTINATION_ROUTES: Record<string, string> = {
  HOME: "/dashboard",
  APPS: "/apps",
  ACCOUNT: "/settings",
};

export const broadcastRoute = (destination: string | null): string | undefined =>
  destination ? DESTINATION_ROUTES[destination] : undefined;

export const broadcastDedupeKey = (id: string): string => `broadcast:${id}`;
