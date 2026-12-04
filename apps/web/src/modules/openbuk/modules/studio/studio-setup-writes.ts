export type StudioSetupAction = "draft" | "publish";

const pendingWrites = new Map<string, Set<Promise<unknown>>>();

export async function trackStudioSetupWrite<T>(workspaceId: string, write: Promise<T>): Promise<T> {
  const writes = pendingWrites.get(workspaceId) ?? new Set<Promise<unknown>>();
  writes.add(write);
  pendingWrites.set(workspaceId, writes);
  try {
    return await write;
  } finally {
    writes.delete(write);
    if (!writes.size) {
      pendingWrites.delete(workspaceId);
    }
  }
}

export function waitForStudioSetupWrites(workspaceId: string) {
  const writes = pendingWrites.get(workspaceId);
  return writes && Promise.allSettled(writes);
}
