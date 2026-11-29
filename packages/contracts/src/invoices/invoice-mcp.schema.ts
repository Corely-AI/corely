import { z } from "zod";
import { CurrencyCodeSchema } from "../money/currency.schema";
import { localDateSchema, utcInstantSchema } from "../shared/local-date.schema";
import { InvoiceLineInputSchema } from "./create-invoice.schema";
import { InvoiceStatusSchema, InvoiceTotalsSchema } from "./invoice.types";

export const InvoiceMcpLookupInputSchema = z
  .object({
    status: InvoiceStatusSchema.optional(),
    dueFrom: localDateSchema.optional(),
    dueTo: localDateSchema.optional(),
  })
  .strict()
  .refine(({ dueFrom, dueTo }) => !dueFrom || !dueTo || dueFrom <= dueTo);

const invoiceMcpSummary = z
  .object({
    id: z.string(),
    number: z.string().nullable(),
    status: InvoiceStatusSchema,
    dueDate: localDateSchema.nullable(),
    currency: CurrencyCodeSchema,
    amountDueCents: z.number().int().nonnegative(),
    sourceUrl: z.string(),
  })
  .strict();

export const InvoiceMcpLookupOutputSchema = z
  .object({
    invoices: z.array(invoiceMcpSummary).max(10),
    retrievedAt: utcInstantSchema,
    truncated: z.boolean(),
  })
  .strict();
export type InvoiceMcpLookupOutput = z.infer<typeof InvoiceMcpLookupOutputSchema>;

const reference = z.string().min(1).max(128);
const draftFields = z.object({
  customerPartyId: reference,
  currency: CurrencyCodeSchema,
  invoiceDate: localDateSchema.optional(),
  dueDate: localDateSchema.optional(),
});
const line = InvoiceLineInputSchema.extend({
  description: z.string().min(1).max(300),
}).strict();
const lines = z.array(line).min(1).max(25);

export const InvoiceMcpCreateDraftInputSchema = draftFields.extend({ lineItems: lines }).strict();
export const InvoiceMcpUpdateDraftInputSchema = z
  .object({
    invoiceId: reference,
    headerPatch: draftFields.partial().strict().optional(),
    lineItems: lines.optional(),
  })
  .strict()
  .refine(({ headerPatch, lineItems }) =>
    Boolean(lineItems || Object.keys(headerPatch ?? {}).length)
  );

export const InvoiceMcpDraftCommandSchema = z.discriminatedUnion("operation", [
  z
    .object({
      operation: z.literal("invoice.createDraft"),
      input: InvoiceMcpCreateDraftInputSchema,
    })
    .strict(),
  z
    .object({
      operation: z.literal("invoice.updateDraft"),
      input: InvoiceMcpUpdateDraftInputSchema,
    })
    .strict(),
]);
export type InvoiceMcpDraftCommand = z.infer<typeof InvoiceMcpDraftCommandSchema>;

const draftPreview = z
  .object({
    customerPartyId: z.string(),
    customerName: z.string().nullable(),
    currency: CurrencyCodeSchema,
    invoiceDate: localDateSchema.nullable(),
    dueDate: localDateSchema.nullable(),
    lineItems: z.array(InvoiceLineInputSchema.strict()),
    totals: InvoiceTotalsSchema,
  })
  .strict();

export const InvoiceMcpDraftPreviewSchema = z
  .object({ before: draftPreview.nullable(), after: draftPreview })
  .strict();
export type InvoiceMcpDraftPreview = z.infer<typeof InvoiceMcpDraftPreviewSchema>;

export const InvoiceMcpSavedDraftSchema = z
  .object({ id: z.string(), sourceUrl: z.string() })
  .strict();
export type InvoiceMcpSavedDraft = z.infer<typeof InvoiceMcpSavedDraftSchema>;
