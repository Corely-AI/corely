import { z } from "zod";
import { TimeExportTotalsSchema } from "./time-export.schema";
import { TimePeriodReopenReasonSchema, TimePeriodStatusSchema } from "./time-period.schema";
import { TimeSyncResultSchema } from "./time-source.schema";
import { TimeCorrectionKindSchema, TimeMonthSchema } from "./working-time.schema";

const id = z.string().trim().min(1).max(160);
const instant = z.string().datetime();
const positive = z.number().int().positive();
const count = z.number().int().nonnegative();

/** Time facts in the outbox. They never carry correction reasons, notes or staff names. */
export const TimeEventTypeSchema = z.enum([
  "time.correction.decided",
  "time.export.created",
  "time.period.approved",
  "time.period.returned",
  "time.period.reopened",
  "time.records.synced",
]);
export type TimeEventType = z.infer<typeof TimeEventTypeSchema>;

const periodFact = z
  .object({
    workspaceId: id,
    staffId: id,
    month: TimeMonthSchema,
    status: TimePeriodStatusSchema,
    periodVersion: positive,
    approvalVersion: positive.nullable(),
  })
  .strict();

export const TimeEventPayloadSchemas = {
  "time.correction.decided": z
    .object({
      workspaceId: id,
      correctionId: id,
      staffId: id,
      recordId: id.nullable(),
      kind: TimeCorrectionKindSchema,
      status: z.enum(["approved", "rejected"]),
      version: positive,
      basedOnRevision: positive.nullable(),
      decidedAt: instant,
    })
    .strict(),
  "time.export.created": TimeExportTotalsSchema.extend({
    workspaceId: id,
    batchId: id,
    month: TimeMonthSchema,
    schemaVersion: z.literal(1),
    /** Present only for a batch that reverses an earlier export. */
    offset: z.literal(true).optional(),
    snapshotIds: z.array(id),
  }).strict(),
  "time.period.approved": periodFact
    .extend({
      snapshotId: id,
      snapshotHash: z.string().regex(/^[a-f0-9]{64}$/),
      workedSeconds: count,
      breakSeconds: count,
      /** Number of warnings the reviewer acknowledged. */
      acknowledgedWarnings: count,
    })
    .strict(),
  "time.period.returned": periodFact,
  "time.period.reopened": periodFact
    .extend({ reasonCode: TimePeriodReopenReasonSchema, snapshotId: id })
    .strict(),
  "time.records.synced": TimeSyncResultSchema.pick({
    status: true,
    error: true,
    windowFrom: true,
    windowTo: true,
    usersRead: true,
    created: true,
    revised: true,
    removed: true,
    restored: true,
  })
    .extend({
      workspaceId: id,
      provider: z.literal("clockify"),
      connectionId: id.nullable(),
    })
    .strict(),
} satisfies Record<TimeEventType, z.ZodTypeAny>;

/** An event type together with its own payload; the Time module sends nothing else. */
export type TimeEvent<T extends TimeEventType = TimeEventType> = {
  [K in T]: { eventType: K; payload: z.infer<(typeof TimeEventPayloadSchemas)[K]> };
}[T];
