import { z } from "zod";
import { VietnameseVatClassificationIdSchema } from "../tax/vietnamese-vat.schema";
import { MAX_POSTED_MONEY_AMOUNT } from "../money/amount";
import { InvoiceDtoSchema, InvoiceServicePeriodSchema } from "./invoice.types";
import { localDateSchema } from "../shared/local-date.schema";

export const InvoiceLineInputSchema = z.object({
  description: z.string(),
  qty: z.number().positive().max(2_147_483_647),
  // Legacy field name. The integer uses the selected currency minor unit.
  unitPriceCents: z.number().int().nonnegative().max(MAX_POSTED_MONEY_AMOUNT),
  vietnamVatClassificationId: VietnameseVatClassificationIdSchema.optional().nullable(),
});

export const CreateInvoiceInputSchema = z.object({
  customerPartyId: z.string(),
  customerContactPartyId: z.string().optional(),
  currency: z.string(),
  notes: z.string().optional(),
  terms: z.string().optional(),
  invoiceDate: localDateSchema.optional(),
  servicePeriod: InvoiceServicePeriodSchema.nullish(),
  dueDate: localDateSchema.optional(),
  lineItems: z.array(InvoiceLineInputSchema).min(1),
  legalEntityId: z.string().optional(),
  paymentMethodId: z.string().optional(),
  // Source tracking for invoices created from sales artifacts
  sourceType: z.enum(["order", "quote", "deal", "manual", "coaching_engagement"]).optional(),
  sourceId: z.string().optional(),
  correctsInvoiceId: z.string().trim().min(1).optional(),
  idempotencyKey: z.string().optional(),
});

export const CreateInvoiceOutputSchema = z.object({
  invoice: InvoiceDtoSchema,
});

export type CreateInvoiceInput = z.infer<typeof CreateInvoiceInputSchema>;
export type CreateInvoiceOutput = z.infer<typeof CreateInvoiceOutputSchema>;
