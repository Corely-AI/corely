import { z } from "zod";
import { CurrencyCodeSchema } from "../money/currency.schema";
import { localDateSchema, utcInstantSchema } from "../shared/local-date.schema";
import { ExpenseStatusSchema } from "./expense.types";

const expenseId = z.string().min(1).max(128);
const draftFields = {
  merchantName: z.string().trim().min(1).max(240),
  expenseDate: localDateSchema.describe("Expense date in YYYY-MM-DD format"),
  totalAmountCents: z
    .number()
    .int()
    .positive()
    .max(2_147_483_647)
    .describe("Recorded amount in the currency's minor units"),
  currency: CurrencyCodeSchema,
  category: z.string().trim().min(1).max(100).optional(),
};

export const ExpenseMcpLookupInputSchema = z
  .object({
    status: ExpenseStatusSchema.optional(),
    fromDate: localDateSchema.optional(),
    toDate: localDateSchema.optional(),
  })
  .strict()
  .refine(({ fromDate, toDate }) => !fromDate || !toDate || fromDate <= toDate, {
    message: "End date must be on or after the start date",
  });

export const ExpenseMcpLookupResultSchema = z
  .object({
    expenses: z
      .array(
        z
          .object({
            id: expenseId,
            expenseDate: localDateSchema,
            status: ExpenseStatusSchema,
            currency: CurrencyCodeSchema,
            totalAmountCents: z.number().int(),
            sourceUrl: z.string().url(),
          })
          .strict()
      )
      .max(10),
    truncated: z.boolean(),
    retrievedAt: utcInstantSchema,
  })
  .strict();

export const ExpenseMcpCreateDraftInputSchema = z.object(draftFields).strict();
export const ExpenseMcpUpdateDraftInputSchema = z
  .object(draftFields)
  .partial()
  .extend({ expenseId })
  .strict()
  .refine(
    ({ expenseId: _id, ...patch }) => Object.values(patch).some((value) => value !== undefined),
    { message: "Set at least one draft field" }
  );

export const ExpenseMcpDraftCommandSchema = z.discriminatedUnion("operation", [
  z
    .object({
      operation: z.literal("expense.createDraft"),
      input: ExpenseMcpCreateDraftInputSchema,
    })
    .strict(),
  z
    .object({
      operation: z.literal("expense.updateDraft"),
      input: ExpenseMcpUpdateDraftInputSchema,
    })
    .strict(),
]);

export const ExpenseMcpDraftResultSchema = z
  .object({ id: expenseId, sourceUrl: z.string().url() })
  .strict();

export type ExpenseMcpDraftCommand = z.infer<typeof ExpenseMcpDraftCommandSchema>;
export type ExpenseMcpDraftResult = z.infer<typeof ExpenseMcpDraftResultSchema>;
export type ExpenseMcpLookupResult = z.infer<typeof ExpenseMcpLookupResultSchema>;
