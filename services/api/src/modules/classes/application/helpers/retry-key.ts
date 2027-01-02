/**
 * The key a classes write is deduplicated on. The idempotency store is keyed by tenant, action
 * and key, while classes records belong to a workspace. Without the workspace in the key, a
 * key reused in another workspace of the tenant would return the first workspace's record.
 */
export const workspaceRetryKey = (workspaceId: string, key: string) => `${workspaceId}:${key}`;
