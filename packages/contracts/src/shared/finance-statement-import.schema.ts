import { z } from "zod";
import { localDateSchema } from "./local-date.schema";
import { PaymentBatchSourceSchema } from "./payment-batch.schema";

export const MAX_FINANCE_STATEMENT_BYTES = 256 * 1024;
export const MAX_FINANCE_STATEMENT_ROWS = 250;

const field = z.string().trim().min(1).max(64);
export const FinanceStatementSourceSchema = z.enum(["BANK", "SUPPLIER"]);
export const FinanceStatementMappingSchema = z
  .object({
    delimiter: z.enum(["COMMA", "TAB", "SEMICOLON"]),
    dateOrder: z.enum(["ISO", "DAY_FIRST", "MONTH_FIRST"]),
    decimalMark: z.enum([".", ","]),
    columns: z.object({
      externalId: field,
      date: field,
      currency: field,
      direction: field,
      amount: field,
      reference: field,
    }),
    debitValue: field,
    creditValue: field,
  })
  .superRefine(({ columns, debitValue, creditValue }, context) => {
    const normalize = (value: string) => value.toUpperCase();
    if (new Set(Object.values(columns).map(normalize)).size !== Object.keys(columns).length) {
      context.addIssue({
        code: "custom",
        path: ["columns"],
        message: "Map each field to a distinct column",
      });
    }
    if (normalize(debitValue) === normalize(creditValue)) {
      context.addIssue({
        code: "custom",
        path: ["creditValue"],
        message: "Choose distinct direction values",
      });
    }
  });

export const FinanceStatementRowSchema = z.object({
  externalId: z.string().min(1).max(128),
  date: localDateSchema,
  currency: z.string().regex(/^[A-Z]{3}$/),
  direction: z.enum(["DEBIT", "CREDIT"]),
  amountMinor: z.number().safe().int().positive(),
  scale: z.number().int().min(0).max(3),
  reference: z.string().max(120),
});

export const FinanceStatementSettingsSchema = z.object({
  bank: FinanceStatementMappingSchema.nullable(),
  supplier: FinanceStatementMappingSchema.nullable(),
});

export const FinanceStatementFileSchema = z.object({
  source: FinanceStatementSourceSchema,
  batchId: z.string().uuid().optional(),
  billIds: z.array(PaymentBatchSourceSchema.shape.id).max(25).optional(),
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .refine(
      (value) =>
        [...value].every(
          (character) => character.charCodeAt(0) >= 32 && character !== "/" && character !== "\\"
        ),
      "File names must use plain text without path separators"
    ),
  content: z.string().min(1).max(MAX_FINANCE_STATEMENT_BYTES),
});

export const FinanceStatementCandidateSchema = z.object({
  source: PaymentBatchSourceSchema,
  revision: z.string().min(1).max(128),
  reference: z.string(),
  payee: z.string().nullable(),
  currency: z.string(),
  scale: z.number().int().min(0).max(3),
  availableMinor: z.number().int().safe().nonnegative(),
  canRecord: z.boolean(),
});

export const FinanceStatementMatchSchema = z.object({
  line: z.number().int().positive(),
  row: FinanceStatementRowSchema.optional(),
  status: z.enum([
    "MALFORMED_ROW",
    "UNSUPPORTED_CURRENCY",
    "DUPLICATE_ID",
    "EXACT",
    "PARTIAL",
    "AMBIGUOUS",
    "MISMATCH",
    "UNMATCHED",
    "RECORDED",
    "POSSIBLE_DUPLICATE",
    "FUTURE_DATE",
    "UNSUPPORTED_DIRECTION",
  ]),
  candidates: z.array(FinanceStatementCandidateSchema),
});
export const FinanceStatementPreviewSchema = z.object({
  fileName: z.string(),
  fileDigest: z.string().length(64),
  batchVersion: z.number().int().positive().nullable(),
  rows: z.array(FinanceStatementMatchSchema),
});
export const ConfirmFinanceStatementSchema = FinanceStatementFileSchema.extend({
  fileDigest: z.string().length(64),
  line: z
    .number()
    .int()
    .min(2)
    .max(MAX_FINANCE_STATEMENT_ROWS + 1),
  batchVersion: z.number().int().positive().nullable(),
  candidate: FinanceStatementCandidateSchema.pick({ source: true, revision: true }),
  confirmed: z.literal(true),
});

export type FinanceStatementSource = z.infer<typeof FinanceStatementSourceSchema>;
export type FinanceStatementMapping = z.infer<typeof FinanceStatementMappingSchema>;
export type FinanceStatementRow = z.infer<typeof FinanceStatementRowSchema>;
export type FinanceStatementSettings = z.infer<typeof FinanceStatementSettingsSchema>;
export type FinanceStatementFile = z.infer<typeof FinanceStatementFileSchema>;
export type FinanceStatementCandidate = z.infer<typeof FinanceStatementCandidateSchema>;
export type FinanceStatementMatch = z.infer<typeof FinanceStatementMatchSchema>;
export type FinanceStatementPreview = z.infer<typeof FinanceStatementPreviewSchema>;
export type ConfirmFinanceStatement = z.infer<typeof ConfirmFinanceStatementSchema>;
