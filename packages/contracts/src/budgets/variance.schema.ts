import { z } from "zod";
import { localDateSchema } from "../shared/local-date.schema";
import { BudgetUtilizationSchema } from "./utilization.schema";

export const BudgetVarianceSchema = z.object({
  utilization: BudgetUtilizationSchema,
  plan: z
    .object({
      version: z.number().int().positive(),
      effectiveFrom: localDateSchema,
      plannedCents: z.number().int().safe().nonnegative(),
      categories: z.array(z.string()),
    })
    .nullable(),
  remainingCents: z.number().int().safe().nullable(),
  warning: z.enum(["nearLimit", "overLimit"]).nullable(),
});

export type BudgetVariance = z.infer<typeof BudgetVarianceSchema>;
