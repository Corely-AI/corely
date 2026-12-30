import { z } from "zod";
import { localDateSchema } from "../shared/local-date.schema";
import { SUPPLIER_INVOICE_VND_LIMIT } from "./supplier-invoice-amounts";

const text = (max: number) => z.string().trim().min(1).max(max);
export const SupplierInvoiceBankNameSchema = text(160);
const email = z.string().trim().max(254).email();
const bankTransfer = z.object({
  bankCountry: text(80),
  accountHolder: text(160),
  swiftBic: z
    .string()
    .trim()
    .regex(/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/i)
    .optional(),
  reference: text(140).optional(),
});

const ibanPayment = bankTransfer.extend({
  method: z.literal("IBAN"),
  iban: z
    .string()
    .trim()
    .regex(/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/i),
});
const localPayment = bankTransfer.extend({
  method: z.literal("LOCAL"),
  accountNumber: text(64),
  routingCode: text(64).optional(),
});

export const SupplierInvoicePaymentSchema = z.discriminatedUnion("method", [
  ibanPayment.strict(),
  localPayment.strict(),
  z.object({ method: z.literal("OTHER"), instructions: text(500) }).strict(),
]);

export const SupplierInvoicePaymentPrefillSchema = z.discriminatedUnion("method", [
  ibanPayment.omit({ reference: true }),
  localPayment.omit({ reference: true }),
  z.object({ method: z.literal("OTHER") }),
]);

export type SupplierInvoicePaymentPrefill = z.infer<typeof SupplierInvoicePaymentPrefillSchema>;

export const SupplierInvoiceDetailsSchema = z
  .object({
    legalName: text(200),
    billingAddress: text(500),
    billingEmail: email,
    vatId: text(60).optional(),
    serviceFrom: localDateSchema.optional(),
    serviceTo: localDateSchema.optional(),
    declaredVatCents: z.number().int().min(0).max(SUPPLIER_INVOICE_VND_LIMIT).optional(),
    payment: SupplierInvoicePaymentSchema,
  })
  .strict()
  .superRefine(({ serviceFrom, serviceTo }, ctx) => {
    if ((serviceFrom || serviceTo) && (!serviceFrom || !serviceTo || serviceTo < serviceFrom)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [serviceFrom ? "serviceTo" : "serviceFrom"],
        message: "Enter a complete service period in date order.",
      });
    }
  });

export const SendSupplierInvoiceRequestSchema = z
  .object({
    recipient: email,
    subject: text(200).refine((value) => !/[\r\n]/.test(value)),
    message: text(2000),
  })
  .strict();

export const SupplierInvoiceScheduleExceptionsSchema = z.array(
  z.enum(["EXTRA_LINE", "MISSING_LINE", "QUANTITY_CHANGED", "PRICE_CHANGED"])
);
export type SupplierInvoiceScheduleExceptions = z.infer<
  typeof SupplierInvoiceScheduleExceptionsSchema
>;

export const SubmittedSupplierInvoiceSchema = z.object({
  details: SupplierInvoiceDetailsSchema,
  bankName: SupplierInvoiceBankNameSchema.optional(),
  supplierPartyId: z.string().min(1),
  currency: z.string().length(3),
  netCents: z.number().int().min(0).max(SUPPLIER_INVOICE_VND_LIMIT),
  scheduleExceptions: SupplierInvoiceScheduleExceptionsSchema.optional(),
});

export type SupplierInvoiceDetails = z.infer<typeof SupplierInvoiceDetailsSchema>;
export type SubmittedSupplierInvoice = z.infer<typeof SubmittedSupplierInvoiceSchema>;
export type SendSupplierInvoiceRequestInput = z.infer<typeof SendSupplierInvoiceRequestSchema>;
