import { z } from "zod";
import type { ClockifyUser, TimeEntryType } from "@corely/contracts";
import type { SourceEntry } from "../../domain/source-import";

// Defensive mapping of the Clockify v1 payloads. The official time-entry reference could
// not be read in full during TIME-01, so only the fields documented in the decision record
// are relied on, unknown fields are ignored and unmapped entries are counted, not imported.
const rawInstant = z.string().refine((value) => Number.isFinite(Date.parse(value)));
/**
 * Provider ids longer than this cannot be stored: record ids are `clockify:<id>` and contract
 * ids allow 160 characters. Longer ids are treated as unidentifiable, never truncated.
 */
export const MAX_PROVIDER_ID_LENGTH = 150;
const providerId = z.string().min(1).max(MAX_PROVIDER_ID_LENGTH);
const rawEntrySchema = z
  .object({
    id: providerId,
    userId: providerId,
    description: z.string().nullable().optional(),
    type: z.string().nullable().optional(),
    timeInterval: z
      .object({ start: rawInstant, end: rawInstant.nullable().optional() })
      .passthrough(),
  })
  .passthrough();
const rawUserSchema = z
  .object({
    id: providerId,
    name: z.string().nullable().optional(),
    email: z.string().nullable().optional(),
    status: z.string().nullable().optional(),
  })
  .passthrough();

const KNOWN_TYPES = new Set<TimeEntryType>(["REGULAR", "BREAK", "HOLIDAY", "TIME_OFF"]);

/**
 * Result of mapping one raw entry. An entry that cannot be imported (unknown type, malformed
 * interval) still reports its id when it is identifiable, so the import treats it as present at
 * the source and never marks a stored record with that id as removed.
 */
export type MappedClockifyEntry =
  | { kind: "entry"; entry: SourceEntry }
  | { kind: "unsupported"; entryId: string | null };

const identifiableId = (raw: unknown): string | null => {
  const parsed = z.object({ id: providerId }).passthrough().safeParse(raw);
  return parsed.success ? parsed.data.id : null;
};

/** Map one raw entry. Entries without a type are REGULAR, as created by the classic timer. */
export function mapClockifyEntry(raw: unknown): MappedClockifyEntry {
  const parsed = rawEntrySchema.safeParse(raw);
  if (!parsed.success) {
    return { kind: "unsupported", entryId: identifiableId(raw) };
  }
  const value = parsed.data;
  const type = (value.type ?? "REGULAR").toUpperCase() as TimeEntryType;
  if (!KNOWN_TYPES.has(type)) {
    return { kind: "unsupported", entryId: value.id };
  }
  const description = value.description?.trim() ?? "";
  return {
    kind: "entry",
    entry: {
      entryId: value.id,
      userId: value.userId,
      startAt: new Date(value.timeInterval.start).toISOString(),
      endAt: value.timeInterval.end ? new Date(value.timeInterval.end).toISOString() : null,
      type,
      description: description ? description.slice(0, 500) : null,
    },
  };
}

export function mapClockifyUser(raw: unknown): ClockifyUser | null {
  const parsed = rawUserSchema.safeParse(raw);
  if (!parsed.success) {
    return null;
  }
  return {
    id: parsed.data.id,
    name: (parsed.data.name ?? "").slice(0, 200),
    email: parsed.data.email ?? null,
    status: parsed.data.status ?? null,
  };
}
