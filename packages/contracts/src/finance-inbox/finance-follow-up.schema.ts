import { z } from "zod";
import { localDateSchema, utcInstantSchema } from "../shared/local-date.schema";
import { PaymentBatchSourceSchema } from "../shared/payment-batch.schema";
import { WorkspaceMembershipRoleSchema } from "../workspaces/workspace.types";

export const FinanceFollowUpPurposeSchema = z.enum(["REVIEW", "PAYMENT", "CREDIT"]);
export const FinanceFollowUpChannelSchema = z.enum(["IN_APP", "EXTERNAL_DRAFT"]);
export const FinanceFollowUpStateSchema = z.enum(["DUE", "SNOOZED", "DISMISSED", "RESOLVED"]);
const userId = z.string().trim().min(1).max(128);
const clockTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const timeZone = z
  .string()
  .max(80)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, "Choose a valid time zone");

const rule = z.object({
  offsetDays: z.number().int().min(0).max(90),
  recipientRole: WorkspaceMembershipRoleSchema.nullable().default(null),
  recipientUserId: userId.nullable(),
});

export const FinanceFollowUpSettingsSchema = z
  .object({
    version: z.number().int().nonnegative(),
    active: z.boolean(),
    timeZone,
    quietHours: z
      .object({ from: clockTime, until: clockTime })
      .refine(({ from, until }) => from !== until, "Quiet hours must differ")
      .nullable(),
    rules: z.object({ REVIEW: rule, PAYMENT: rule, CREDIT: rule }),
    channels: z
      .array(FinanceFollowUpChannelSchema)
      .min(1)
      .max(2)
      .refine((channels) => new Set(channels).size === channels.length),
    maximumAttempts: z.number().int().min(1).max(5),
    repeatAfterHours: z.number().int().min(12).max(168),
  })
  .strict();

export const FinanceFollowUpReferenceSchema = z
  .discriminatedUnion("kind", [
    z
      .object({
        kind: z.literal("RECORD"),
        source: z.enum(["VENDOR_BILL", "CLAIM"]),
        id: z.string().min(1).max(256),
        purpose: FinanceFollowUpPurposeSchema,
      })
      .strict(),
    z
      .object({
        kind: z.literal("BATCH"),
        batchId: z.string().uuid(),
        source: PaymentBatchSourceSchema,
        purpose: z.literal("PAYMENT"),
      })
      .strict(),
  ])
  .refine(
    (reference) =>
      reference.kind !== "RECORD" ||
      reference.source === "VENDOR_BILL" ||
      reference.purpose !== "CREDIT"
  );

export const FinanceFollowUpQuerySchema = z
  .object({
    batchId: z.string().uuid().optional(),
    cursor: z.string().min(1).max(4000).optional(),
    state: FinanceFollowUpStateSchema.optional(),
  })
  .strict()
  .refine(({ batchId, cursor }) => !batchId || !cursor);

const change = z.object({
  reference: FinanceFollowUpReferenceSchema,
  sourceRevision: z.string().min(1).max(128),
  version: z.number().int().nonnegative(),
});
const reason = z.string().trim().min(1).max(300);
export const FinanceFollowUpActionSchema = z.discriminatedUnion("action", [
  change.extend({ action: z.literal("TRACK") }).strict(),
  change.extend({ action: z.literal("SNOOZE"), until: localDateSchema, reason }).strict(),
  change.extend({ action: z.literal("REASSIGN"), recipientUserId: userId, reason }).strict(),
  change.extend({ action: z.literal("DISMISS"), reason }).strict(),
  change.extend({ action: z.literal("DRAFT_EXTERNAL"), confirmed: z.literal(true) }).strict(),
]);

export const FinanceFollowUpHistorySchema = z.object({
  action: z.enum([
    "TRACK",
    "SNOOZE",
    "REASSIGN",
    "DISMISS",
    "DRAFT_EXTERNAL",
    "REMINDER",
    "RESOLVED",
  ]),
  at: utcInstantSchema,
  reason: z.string().nullable(),
});
export const FinanceFollowUpItemSchema = z.object({
  reference: FinanceFollowUpReferenceSchema,
  label: z.string(),
  sourceRevision: z.string(),
  version: z.number().int().nonnegative(),
  state: FinanceFollowUpStateSchema,
  dueOn: localDateSchema,
  nextReminderAt: utcInstantSchema.nullable(),
  snoozedUntil: localDateSchema.nullable(),
  attempts: z.number().int().nonnegative(),
  canAct: z.boolean(),
  canTrack: z.boolean(),
  recipientUserId: userId.nullable(),
  history: z.array(FinanceFollowUpHistorySchema),
});
export const FinanceFollowUpListSchema = z.object({
  items: z.array(FinanceFollowUpItemSchema),
  nextCursor: z.string().nullable(),
  canManage: z.boolean(),
  settings: FinanceFollowUpSettingsSchema.nullable(),
  remindersActive: z.boolean(),
  externalDraftsAvailable: z.boolean(),
});
export const FinanceFollowUpResultSchema = z.object({
  item: FinanceFollowUpItemSchema,
  draft: z.string().nullable(),
});
export const FINANCE_FOLLOW_UP_DUE = "finance.follow-up.due";
export const FinanceFollowUpDueSchema = z.object({
  workspaceId: z.string().min(1),
  id: z.string().min(1),
  version: z.number().int().positive(),
});

export type FinanceFollowUpSettings = z.infer<typeof FinanceFollowUpSettingsSchema>;
export type FinanceFollowUpReference = z.infer<typeof FinanceFollowUpReferenceSchema>;
export type FinanceFollowUpQuery = z.infer<typeof FinanceFollowUpQuerySchema>;
export type FinanceFollowUpAction = z.infer<typeof FinanceFollowUpActionSchema>;
export type FinanceFollowUpItem = z.infer<typeof FinanceFollowUpItemSchema>;
export type FinanceFollowUpHistory = z.infer<typeof FinanceFollowUpHistorySchema>;
export type FinanceFollowUpList = z.infer<typeof FinanceFollowUpListSchema>;
