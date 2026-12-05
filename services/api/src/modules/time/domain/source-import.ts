import { createHash } from "node:crypto";
import type { TimeEntryType, TimeRecord, TimeSourceRevision } from "@corely/contracts";

/** A provider entry after defensive mapping. Instants are normalized UTC ISO strings. */
export interface SourceEntry {
  entryId: string;
  userId: string;
  startAt: string;
  endAt: string | null;
  type: TimeEntryType;
  description: string | null;
}

export interface ImportContext {
  workspaceId: string;
  connectionId: string;
  providerWorkspaceId: string;
  providerUserId: string;
  staffId: string;
  seenAt: string;
  /** The fully-read window [from, to). Entries starting inside it and missing are removed at source. */
  windowFrom: string;
  windowTo: string;
}

export interface ImportCounts {
  created: number;
  revised: number;
  unchanged: number;
  removed: number;
  restored: number;
}

export const MAX_REVISIONS = 200;

export const recordIdFor = (providerEntryId: string) => `clockify:${providerEntryId}`;

export function revisionHash(entry: SourceEntry): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        entry.userId,
        entry.startAt,
        entry.endAt,
        entry.type,
        entry.description ?? null,
      ])
    )
    .digest("hex");
}

function latest(record: TimeRecord): TimeSourceRevision {
  return record.revisions[record.revisions.length - 1];
}

function appendRevision(record: TimeRecord, revision: TimeSourceRevision): TimeSourceRevision[] {
  const revisions = [...record.revisions, revision];
  // Keep the first import and the most recent history if a provider entry churns excessively.
  return revisions.length > MAX_REVISIONS
    ? [revisions[0], ...revisions.slice(revisions.length - (MAX_REVISIONS - 1))]
    : revisions;
}

/**
 * Apply one fully-read provider user window to the stored records. Pure and deterministic:
 * a replay of identical entries only refreshes `lastSeenAt`; a changed entry appends a
 * source revision; a stored entry missing from the window is marked removed at source.
 */
export function importUserEntries(
  existing: TimeRecord[],
  entries: SourceEntry[],
  ctx: ImportContext
): { changed: TimeRecord[]; counts: ImportCounts } {
  const counts: ImportCounts = { created: 0, revised: 0, unchanged: 0, removed: 0, restored: 0 };
  const byEntry = new Map(existing.map((record) => [record.providerEntryId, record]));
  const fetched = new Map<string, SourceEntry>();
  for (const entry of entries) {
    if (entry.userId === ctx.providerUserId) {
      fetched.set(entry.entryId, entry);
    }
  }
  const changed: TimeRecord[] = [];
  for (const entry of [...fetched.values()].sort((a, b) => a.entryId.localeCompare(b.entryId))) {
    const hash = revisionHash(entry);
    const fields = {
      startAt: entry.startAt,
      endAt: entry.endAt,
      type: entry.type,
      description: entry.description ? entry.description.slice(0, 500) : null,
      hash,
      seenAt: ctx.seenAt,
    };
    const record = byEntry.get(entry.entryId);
    if (!record) {
      counts.created += 1;
      changed.push({
        id: recordIdFor(entry.entryId),
        workspaceId: ctx.workspaceId,
        staffId: ctx.staffId,
        provider: "clockify",
        connectionId: ctx.connectionId,
        providerWorkspaceId: ctx.providerWorkspaceId,
        providerEntryId: entry.entryId,
        providerUserId: entry.userId,
        firstSeenAt: ctx.seenAt,
        lastSeenAt: ctx.seenAt,
        removedAtSource: null,
        revisions: [{ ...fields, revision: 1 }],
      });
      continue;
    }
    const current = latest(record);
    const base = {
      ...record,
      staffId: ctx.staffId,
      connectionId: ctx.connectionId,
      lastSeenAt: ctx.seenAt,
      removedAtSource: null,
    };
    if (current.hash === hash) {
      if (record.removedAtSource) {
        counts.restored += 1;
      } else {
        counts.unchanged += 1;
      }
      changed.push(base);
      continue;
    }
    counts.revised += 1;
    changed.push({
      ...base,
      revisions: appendRevision(record, { ...fields, revision: current.revision + 1 }),
    });
  }
  for (const record of existing) {
    const start = latest(record).startAt;
    if (
      record.providerUserId === ctx.providerUserId &&
      record.providerWorkspaceId === ctx.providerWorkspaceId &&
      !record.removedAtSource &&
      !fetched.has(record.providerEntryId) &&
      Date.parse(start) >= Date.parse(ctx.windowFrom) &&
      Date.parse(start) < Date.parse(ctx.windowTo)
    ) {
      counts.removed += 1;
      changed.push({ ...record, removedAtSource: ctx.seenAt });
    }
  }
  return { changed, counts };
}
