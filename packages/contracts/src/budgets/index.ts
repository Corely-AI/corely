import { z } from "zod";
import { localDateSchema, utcInstantSchema } from "../shared/local-date.schema";

export * from "./utilization.schema";
export * from "./variance.schema";

export const BudgetPermissions = {
  read: "budgets.plans.read",
  manage: "budgets.plans.manage",
  publish: "budgets.plans.publish",
} as const;

export const BudgetMonthSchema = z.string().regex(/^(?!0000|9999)\d{4}-(0[1-9]|1[0-2])$/);
const VersionNumberSchema = z.number().int().safe().nonnegative();
export const BudgetAmountSchema = z.number().int().nonnegative().max(90_000_000_000_000);
const AllocationTargetSchema = z.string().trim().min(1).max(100);

export const BudgetAllocationSchema = z
  .object({
    category: AllocationTargetSchema,
    dimension: z.enum(["workspace", "team", "location"]),
    target: AllocationTargetSchema.optional(),
    amountCents: BudgetAmountSchema,
  })
  .strict()
  .refine(({ dimension, target }) => (dimension === "workspace") === (target === undefined), {
    message: "Specify a target for team and location allocations only",
    path: ["target"],
  });

export const normalizeBudgetCategory = (value: string) =>
  value.normalize("NFKC").trim().toLowerCase();

export const BudgetDraftSchema = z
  .object({
    expectedVersion: VersionNumberSchema,
    allocations: z.array(BudgetAllocationSchema).min(1).max(100),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export const BudgetPublishSchema = z
  .object({
    expectedVersion: VersionNumberSchema.positive(),
    effectiveFrom: localDateSchema,
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export const BudgetVersionSchema = z.object({
  month: BudgetMonthSchema,
  version: VersionNumberSchema.positive(),
  status: z.enum(["draft", "published"]),
  currency: z.literal("EUR"),
  allocations: z.array(BudgetAllocationSchema),
  actorId: z.string(),
  recordedAt: utcInstantSchema,
  reason: z.string(),
  effectiveFrom: localDateSchema.nullable(),
});

export const BudgetPeriodSchema = z.object({
  month: BudgetMonthSchema,
  currentVersion: VersionNumberSchema.positive(),
  publishedVersion: VersionNumberSchema.positive().nullable(),
});

export const BudgetPlanSchema = z.object({
  versions: z.array(BudgetVersionSchema),
  canManage: z.boolean(),
  canPublish: z.boolean(),
});

export const BudgetPlansSchema = z.object({
  periods: z.array(BudgetPeriodSchema),
  canManage: z.boolean(),
});

export type BudgetAllocation = z.infer<typeof BudgetAllocationSchema>;
export type BudgetDraft = z.infer<typeof BudgetDraftSchema>;
export type BudgetPublish = z.infer<typeof BudgetPublishSchema>;
export type BudgetVersion = z.infer<typeof BudgetVersionSchema>;
export type BudgetPeriod = z.infer<typeof BudgetPeriodSchema>;
