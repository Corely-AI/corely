import { z } from "zod";
import { ASSETS_LIMITS, AssetsLocalDateSchema } from "./common.schema";
import { CustodianSchema, CustodyEquipmentSummarySchema } from "./custody.schema";
import { EquipmentConditionSchema } from "./equipment.schema";

/** Outbox event that wakes a scheduled follow-up reminder. */
export const EquipmentReminderEvent = "assets.equipment-reminder.due";
export const EquipmentReminderEventSchema = z
  .object({
    workspaceId: z.string().min(1),
    reminderKey: z.string().min(1).max(200),
    version: z.number().int().positive(),
  })
  .strict();

export const FollowUpKindSchema = z.enum(["RETURN", "WARRANTY"]);

/**
 * One reminder per item, source record and due date. A changed date or a recorded return makes
 * a scheduled reminder `OUTDATED`; `BLOCKED` means its creator may no longer create the task or
 * the chosen owner is no longer active.
 */
export const EquipmentReminderSchema = z
  .object({
    key: z.string().min(1).max(200),
    version: z.number().int().positive(),
    equipmentId: z.string().uuid(),
    kind: FollowUpKindSchema,
    /** The custody assignment for a return, the equipment record for a warranty. */
    sourceId: z.string().uuid(),
    dueDate: AssetsLocalDateSchema,
    remindOn: AssetsLocalDateSchema,
    ownerStaffId: z.string().uuid(),
    language: z.enum(["en", "de", "vi"]),
    status: z.enum(["SCHEDULED", "TASK_CREATED", "OUTDATED", "BLOCKED", "CANCELLED"]),
    taskId: z.string().uuid().nullable(),
    createdByUserId: z.string().min(1),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export const FollowUpReminderViewSchema = EquipmentReminderSchema.pick({
  version: true,
  status: true,
  remindOn: true,
  taskId: true,
}).strict();

/** Where a due date comes from, so a reader can check it. */
export const DueDateSourceSchema = z
  .object({
    recordType: z.enum(["custody-assignment", "equipment"]),
    recordId: z.string().uuid(),
    field: z.enum(["expectedReturnDate", "warrantyEndDate"]),
    recordedAt: z.string().datetime(),
  })
  .strict();

export const FollowUpItemSchema = z
  .object({
    kind: FollowUpKindSchema,
    equipment: CustodyEquipmentSummarySchema,
    dueDate: AssetsLocalDateSchema,
    overdue: z.boolean(),
    source: DueDateSourceSchema,
    /** Returns only. */
    custodian: CustodianSchema.nullable(),
    reminder: FollowUpReminderViewSchema.nullable(),
    canRemind: z.boolean(),
    canCancel: z.boolean(),
  })
  .strict();

const followUpFilter = {
  kind: FollowUpKindSchema.optional(),
  /** Overdue dates are always included. */
  withinDays: z.coerce.number().int().min(0).max(365).default(30),
};
export const ListFollowUpsQuerySchema = z
  .object({
    ...followUpFilter,
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(ASSETS_LIMITS.pageSizeMax).default(25),
  })
  .strict();
export const ExportFollowUpsQuerySchema = z.object(followUpFilter).strict();
export const FollowUpListSchema = z
  .object({
    items: z.array(FollowUpItemSchema),
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    /** Calendar date (UTC) the list was evaluated for. */
    asOf: AssetsLocalDateSchema,
    access: z.object({ canReadCustody: z.boolean(), canUseTasks: z.boolean() }).strict(),
  })
  .strict();

export const CreateReminderSchema = z
  .object({
    kind: FollowUpKindSchema,
    sourceId: z.string().uuid(),
    /** The date the user saw; a changed date is refused. */
    dueDate: AssetsLocalDateSchema,
    remindOn: AssetsLocalDateSchema,
    ownerStaffId: z.string().uuid(),
    /** Language of the generated task title. */
    language: z.enum(["en", "de", "vi"]).default("en"),
  })
  .strict()
  .refine((value) => value.remindOn <= value.dueDate || value.kind === "RETURN", {
    message: "Remind on or before the warranty end date",
    path: ["remindOn"],
  });
export const CancelReminderSchema = z
  .object({
    kind: FollowUpKindSchema,
    sourceId: z.string().uuid(),
    dueDate: AssetsLocalDateSchema,
    version: z.number().int().positive(),
  })
  .strict();
export const ReminderResultSchema = z.object({ reminder: FollowUpReminderViewSchema }).strict();

/** Deterministic checklist for taking an item back. Reading it records nothing. */
export const ReturnChecklistSchema = z
  .object({
    equipment: CustodyEquipmentSummarySchema,
    custodian: CustodianSchema,
    assignedAt: z.string().datetime(),
    expectedReturnDate: AssetsLocalDateSchema.nullable(),
    steps: z.array(
      z.discriminatedUnion("code", [
        z.object({
          code: z.literal("CHECK_IDENTIFIERS"),
          assetTag: z.string(),
          serialNumber: z.string().nullable(),
        }),
        z.object({
          code: z.literal("COMPARE_CONDITION"),
          conditionAtHandover: EquipmentConditionSchema,
        }),
        z.object({ code: z.literal("CHECK_HANDOVER_NOTE"), note: z.string() }),
        z.object({ code: z.literal("ARRANGE_WITH_DEPARTED") }),
        z.object({ code: z.literal("RECORD_RETURN") }),
      ])
    ),
    sources: z.array(
      z
        .object({
          type: z.enum(["equipment", "custody-assignment"]),
          recordId: z.string().uuid(),
          version: z.number().int().positive(),
          path: z.string(),
        })
        .strict()
    ),
    preparedAt: z.string().datetime(),
  })
  .strict();

/** Optional link to a vendor bill owned by Purchasing. No amount is copied or shown. */
export const PurchaseReferenceSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("none"), version: z.number().int().nonnegative() }).strict(),
  z.object({ status: z.literal("unavailable"), version: z.number().int().positive() }).strict(),
  z
    .object({
      status: z.literal("available"),
      version: z.number().int().positive(),
      vendorBillId: z.string(),
      billNumber: z.string().nullable(),
      billDate: AssetsLocalDateSchema.nullable(),
    })
    .strict(),
]);
export const SetPurchaseReferenceSchema = z
  .object({
    /** `0` when no link was recorded before. */
    version: z.number().int().nonnegative(),
    vendorBillId: z
      .string()
      .regex(/^[a-zA-Z0-9_-]{1,160}$/)
      .nullable(),
  })
  .strict();

export const AssetsTools = {
  find: "assets_findEquipment",
  returnChecklist: "assets_prepareReturnChecklist",
} as const;
export const FindEquipmentToolInputSchema = z
  .object({ query: z.string().trim().min(1).max(ASSETS_LIMITS.nameMax) })
  .strict();
export const ReturnChecklistToolInputSchema = z.object({ equipmentId: z.string().uuid() }).strict();

export type FollowUpKind = z.infer<typeof FollowUpKindSchema>;
export type EquipmentReminder = z.infer<typeof EquipmentReminderSchema>;
export type DueDateSource = z.infer<typeof DueDateSourceSchema>;
export type FollowUpItem = z.infer<typeof FollowUpItemSchema>;
export type FollowUpList = z.infer<typeof FollowUpListSchema>;
export type CreateReminder = z.infer<typeof CreateReminderSchema>;
export type CancelReminder = z.infer<typeof CancelReminderSchema>;
export type ReminderResult = z.infer<typeof ReminderResultSchema>;
export type ReturnChecklist = z.infer<typeof ReturnChecklistSchema>;
export type PurchaseReference = z.infer<typeof PurchaseReferenceSchema>;
