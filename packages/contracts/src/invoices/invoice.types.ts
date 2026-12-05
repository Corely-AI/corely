import { z } from "zod";
import { VietnameseVatClassificationIdSchema } from "../tax/vietnamese-vat.schema";
import { InvoiceEmailDeliveryStatusSchema } from "./send-invoice.schema";
import { CurrencyCodeSchema } from "../money/currency.schema";

import { CustomerDtoSchema } from "../customers/customer.types";
import { localDateSchema, utcInstantSchema } from "../shared/local-date.schema";
import {
  InvoiceAccountingTraceSchema,
  InvoiceReceiptChannelSchema,
} from "./invoice-accounting.schema";

export const InvoiceStatusSchema = z.enum(["DRAFT", "ISSUED", "SENT", "PAID", "CANCELED"]);
export type InvoiceStatus = z.infer<typeof InvoiceStatusSchema>;

export const PdfStatusSchema = z.enum(["NONE", "GENERATING", "READY", "FAILED"]);
export type PdfStatus = z.infer<typeof PdfStatusSchema>;

export const InvoiceServicePeriodSchema = z
  .object({
    startDate: localDateSchema,
    endDate: localDateSchema,
  })
  .refine(({ startDate, endDate }) => startDate <= endDate, {
    path: ["endDate"],
    message: "Service period must end on or after its start date.",
  });
export type InvoiceServicePeriod = z.infer<typeof InvoiceServicePeriodSchema>;

export const InvoiceLineSchema = z.object({
  id: z.string(),
  description: z.string(),
  qty: z.number().positive(),
  unitPriceCents: z.number().int().nonnegative(),
  vietnamVatClassificationId: VietnameseVatClassificationIdSchema.optional().nullable(),
});
export type InvoiceLineDto = z.infer<typeof InvoiceLineSchema>;

export const InvoicePaymentSchema = z.object({
  id: z.string(),
  amountCents: z.number().int().positive(),
  paidAt: utcInstantSchema,
  note: z.string().optional(),
  receiptChannel: InvoiceReceiptChannelSchema.optional(),
});
export type InvoicePaymentDto = z.infer<typeof InvoicePaymentSchema>;

export const InvoiceCreditAdjustmentSchema = z.object({
  id: z.string(),
  reference: z.string(),
  amountCents: z.number().int().positive(),
  appliedAt: utcInstantSchema,
  note: z.string().optional(),
});
export type InvoiceCreditAdjustmentDto = z.infer<typeof InvoiceCreditAdjustmentSchema>;

export const InvoiceTotalsSchema = z.object({
  subtotalCents: z.number().int(),
  taxCents: z.number().int(),
  discountCents: z.number().int(),
  totalCents: z.number().int(),
  paidCents: z.number().int(),
  creditedCents: z.number().int().nonnegative().optional(),
  dueCents: z.number().int(),
});
export type InvoiceTotalsDto = z.infer<typeof InvoiceTotalsSchema>;

export const InvoiceEmailDeliverySummarySchema = z.object({
  id: z.string(),
  to: z.string(),
  status: InvoiceEmailDeliveryStatusSchema,
  createdAt: utcInstantSchema,
  updatedAt: utcInstantSchema,
});
export type InvoiceEmailDeliverySummary = z.infer<typeof InvoiceEmailDeliverySummarySchema>;

export const InvoiceDtoSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  number: z.string().nullable(),
  status: InvoiceStatusSchema,
  customerPartyId: z.string(),
  billToName: z.string().nullable().optional(),
  billToEmail: z.string().email().nullable().optional(),
  billToVatId: z.string().nullable().optional(),
  billToAddressLine1: z.string().nullable().optional(),
  billToAddressLine2: z.string().nullable().optional(),
  billToCity: z.string().nullable().optional(),
  billToPostalCode: z.string().nullable().optional(),
  billToCountry: z.string().nullable().optional(),
  currency: CurrencyCodeSchema,
  amountScale: z.union([z.literal(0), z.literal(2)]).optional(),
  notes: z.string().optional().nullable(),
  terms: z.string().optional().nullable(),
  invoiceDate: localDateSchema.nullable(),
  servicePeriod: InvoiceServicePeriodSchema.nullish(),
  dueDate: localDateSchema.nullable(),
  issuedAt: utcInstantSchema.nullable(),
  sentAt: utcInstantSchema.nullable(),
  createdAt: utcInstantSchema,
  updatedAt: utcInstantSchema,
  lineItems: z.array(InvoiceLineSchema),
  payments: z.array(InvoicePaymentSchema).optional(),
  accountingTrace: InvoiceAccountingTraceSchema.optional(),
  credits: z.array(InvoiceCreditAdjustmentSchema).optional(),
  emailDeliveries: z.array(InvoiceEmailDeliverySummarySchema).optional(),
  receivablesTimeZone: z.string().optional(),
  totals: InvoiceTotalsSchema,
  pdfStorageKey: z.string().nullable().optional(),
  pdfGeneratedAt: utcInstantSchema.nullable().optional(),
  pdfSourceVersion: z.string().nullable().optional(),
  pdfStatus: PdfStatusSchema.optional(),
  pdfFailureReason: z.string().nullable().optional(),
  // Sales source tracking
  sourceType: z
    .enum([
      "order",
      "quote",
      "deal",
      "manual",
      "coaching_engagement",
      "invoice_correction",
      "time_billing",
      "appointment",
    ])
    .nullable()
    .optional(),
  sourceId: z.string().nullable().optional(),

  // Issuer & Payment Config
  legalEntityId: z.string().nullable().optional(),
  paymentMethodId: z.string().nullable().optional(),
  issuerSnapshot: z.any().nullable().optional(),
  taxSnapshot: z.any().nullable().optional(),
  paymentSnapshot: z.any().nullable().optional(),
  customer: CustomerDtoSchema.optional(),
});
export type InvoiceDto = z.infer<typeof InvoiceDtoSchema>;
