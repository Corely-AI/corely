import { z } from "zod";
import { localDateSchema } from "../shared/local-date.schema";

const isTimeZone = (value: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

export const PurchaseOrderScheduleSettingsSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    supplierPartyId: z.string().min(1).max(150),
    startDate: localDateSchema,
    endDate: localDateSchema.nullable(),
    frequency: z.enum(["WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY"]),
    timeZone: z.string().max(80).refine(isTimeZone, "Choose a valid time zone."),
    dueDays: z.number().int().min(0).max(90),
    currency: z.string().regex(/^[A-Z]{3}$/),
    priceToleranceMinor: z.number().int().min(0).max(2_000_000_000),
    lines: z
      .array(
        z.object({
          description: z.string().trim().min(1).max(500),
          quantity: z.number().int().positive().max(1_000_000),
          expectedUnitPriceMinor: z.number().int().min(0).max(2_000_000_000).nullable(),
        })
      )
      .min(1)
      .max(100),
    reminder: z
      .object({
        limit: z.number().int().min(1).max(5),
        intervalDays: z.number().int().min(1).max(14),
        confirmedRecipient: z.string().email().max(320),
      })
      .nullable(),
  })
  .refine((value) => !value.endDate || value.endDate >= value.startDate, {
    path: ["endDate"],
    message: "The end date must be on or after the start date.",
  })
  .refine(
    (value) =>
      value.lines.reduce(
        (total, line) => total + Math.round((line.expectedUnitPriceMinor ?? 0) * line.quantity),
        0
      ) <= 2_000_000_000,
    { path: ["lines"], message: "The expected order total is too large." }
  );

export const SavePurchaseOrderScheduleSchema = z.object({
  settings: PurchaseOrderScheduleSettingsSchema,
  expectedVersion: z.number().int().positive().optional(),
  commandId: z.string().uuid(),
});

export const ChangePurchaseOrderScheduleSchema = z.object({
  action: z.enum(["PAUSE", "RESUME", "SKIP", "END"]),
  expectedVersion: z.number().int().positive(),
  commandId: z.string().uuid(),
});

export const PurchaseOrderScheduleSchema = z.object({
  id: z.string().uuid(),
  version: z.number().int().positive(),
  settings: PurchaseOrderScheduleSettingsSchema,
  status: z.enum(["ACTIVE", "PAUSED", "ENDED", "NEEDS_ATTENTION"]),
  canStopReminders: z.boolean().optional(),
  nextDate: localDateSchema.nullable(),
  lastOrderId: z.string().nullable(),
  issue: z.enum(["SUPPLIER_UNAVAILABLE", "ACCESS_REVOKED"]).nullable(),
});

export type PurchaseOrderScheduleSettings = z.infer<typeof PurchaseOrderScheduleSettingsSchema>;
export type SavePurchaseOrderScheduleInput = z.infer<typeof SavePurchaseOrderScheduleSchema>;
export type ChangePurchaseOrderScheduleInput = z.infer<typeof ChangePurchaseOrderScheduleSchema>;
export type PurchaseOrderSchedule = z.infer<typeof PurchaseOrderScheduleSchema>;
