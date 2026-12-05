import { z } from "zod";
import type { ClockifyUser, TimeEntryType } from "@corely/contracts";
import type { SourceEntry } from "../../domain/source-import";

// Defensive mapping of the Clockify v1 payloads. The official time-entry reference could
// not be read in full during TIME-01, so only the fields documented in the decision record
// are relied on, unknown fields are ignored and unmapped entries are counted, not imported.
const rawInstant = z.string().refine((value) => Number.isFinite(Date.parse(value)));
const rawEntrySchema = z
  .object({
    id: z.string().min(1).max(160),
    userId: z.string().min(1).max(160),
    description: z.string().nullable().optional(),
    type: z.string().nullable().optional(),
    timeInterval: z
      .object({ start: rawInstant, end: rawInstant.nullable().optional() })
      .passthrough(),
  })
  .passthrough();
const rawUserSchema = z
  .object({
    id: z.string().min(1).max(160),
    name: z.string().nullable().optional(),
    email: z.string().nullable().optional(),
    status: z.string().nullable().optional(),
  })
  .passthrough();

const KNOWN_TYPES = new Set<TimeEntryType>(["REGULAR", "BREAK", "HOLIDAY", "TIME_OFF"]);

/** Map one raw entry. Entries without a type are REGULAR, as created by the classic timer. */
export function mapClockifyEntry(raw: unknown): SourceEntry | null {
  const parsed = rawEntrySchema.safeParse(raw);
  if (!parsed.success) {
    return null;
  }
  const value = parsed.data;
  const type = (value.type ?? "REGULAR").toUpperCase() as TimeEntryType;
  if (!KNOWN_TYPES.has(type)) {
    return null;
  }
  const description = value.description?.trim() ?? "";
  return {
    entryId: value.id,
    userId: value.userId,
    startAt: new Date(value.timeInterval.start).toISOString(),
    endAt: value.timeInterval.end ? new Date(value.timeInterval.end).toISOString() : null,
    type,
    description: description ? description.slice(0, 500) : null,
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
