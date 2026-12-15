import { z } from "zod";
import { localDateSchema, utcInstantSchema } from "../shared/local-date.schema";

const Cents = z.number().int().safe().nonnegative();
export const BudgetSpendIssueSchema = z.enum([
  "missingDate",
  "unsupportedCurrency",
  "possibleDuplicate",
  "unreconciled",
]);
export type BudgetSpendIssue = z.infer<typeof BudgetSpendIssueSchema>;

export const BudgetBillSpendSchema = z.object({
  billId: z.string(),
  billNumber: z.string().nullable(),
  billDate: localDateSchema,
  category: z.string().nullable(),
  committedCents: Cents,
  actualCents: Cents,
  payments: z.array(z.object({ id: z.string(), date: localDateSchema, amountCents: Cents })),
});

export const BudgetUtilizationSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("unavailable"),
    reason: z.enum(["sourceAccess", "sourceError", "sourceLimit"]),
  }),
  z.object({
    status: z.literal("available"),
    observedAt: utcInstantSchema,
    currency: z.literal("EUR"),
    committedCents: Cents,
    actualCents: Cents,
    bills: z.array(BudgetBillSpendSchema),
    excluded: z.array(z.object({ billId: z.string(), reason: BudgetSpendIssueSchema })),
  }),
]);
export type BudgetBillSpend = z.infer<typeof BudgetBillSpendSchema>;
export type BudgetUtilization = z.infer<typeof BudgetUtilizationSchema>;
