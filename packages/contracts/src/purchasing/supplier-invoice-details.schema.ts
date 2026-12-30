import { z } from "zod";
import { localDateSchema } from "../shared/local-date.schema";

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

export const SupplierInvoicePaymentSchema = z.discriminatedUnion("method", [
  bankTransfer
    .extend({
      method: z.literal("IBAN"),
      iban: z
        .string()
        .trim()
        .regex(/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/i),
    })
    .strict(),
  bankTransfer
    .extend({
      method: z.literal("LOCAL"),
      accountNumber: text(64),
      routingCode: text(64).optional(),
    })
    .strict(),
  z.object({ method: z.literal("OTHER"), instructions: text(500) }).strict(),
]);

export const SupplierInvoiceDetailsSchema = z
  .object({
    legalName: text(200),
    billingAddress: text(500),
    billingEmail: email,
    vatId: text(60).optional(),
    serviceFrom: localDateSchema.optional(),
    serviceTo: localDateSchema.optional(),
    declaredVatCents: z.number().int().min(0).max(2_000_000_000).optional(),
    payment: SupplierInvoicePaymentSchema,
  })
  .strict()
  .refine(
    ({ serviceFrom, serviceTo }) =>
      (!serviceFrom && !serviceTo) || Boolean(serviceFrom && serviceTo && serviceTo >= serviceFrom),
    { path: ["serviceTo"], message: "Enter a complete service period in date order." }
  );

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
  netCents: z.number().int().min(0).max(2_000_000_000),
  scheduleExceptions: SupplierInvoiceScheduleExceptionsSchema.optional(),
});

export type SupplierInvoiceDetails = z.infer<typeof SupplierInvoiceDetailsSchema>;
export type SubmittedSupplierInvoice = z.infer<typeof SubmittedSupplierInvoiceSchema>;
export type SendSupplierInvoiceRequestInput = z.infer<typeof SendSupplierInvoiceRequestSchema>;
