import { z } from "zod";
import { localDateSchema } from "../shared/local-date.schema";
import { PurchaseOrderLineItemSchema } from "./purchase-order.types";
import { VendorBillLineInputSchema } from "./create-vendor-bill.schema";
import {
  SupplierInvoiceBankNameSchema,
  SupplierInvoiceDetailsSchema,
} from "./supplier-invoice-details.schema";

export const SupplierInvoiceAccessSchema = z
  .object({ token: z.string().regex(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/) })
  .strict();

const SupplierInvoiceLineSchema = VendorBillLineInputSchema.pick({
  description: true,
  quantity: true,
  unitCostCents: true,
})
  .extend({
    description: z.string().trim().min(1).max(500),
    quantity: z.number().int().min(1).max(1_000_000),
    unitCostCents: z.number().int().min(0).max(2_000_000_000),
  })
  .strict();

const SuggestedOrderLineSchema = PurchaseOrderLineItemSchema.pick({
  description: true,
  quantity: true,
  unitCostCents: true,
  unitPriceUnset: true,
}).strict();

export const SubmitSupplierInvoiceSchema = SupplierInvoiceAccessSchema.extend({
  billNumber: z.string().trim().min(1).max(100),
  billDate: localDateSchema,
  dueDate: localDateSchema,
  notes: z.string().trim().max(2000).optional(),
  details: SupplierInvoiceDetailsSchema.optional(),
  bankName: SupplierInvoiceBankNameSchema.optional(),
  lineItems: z.array(SupplierInvoiceLineSchema).min(1).max(100),
})
  .strict()
  .refine((value) => value.dueDate >= value.billDate, {
    path: ["dueDate"],
    message: "The due date must be on or after the invoice date.",
  })
  .refine(
    ({ bankName, details }) =>
      bankName === undefined ||
      details?.payment.method === "IBAN" ||
      details?.payment.method === "LOCAL",
    { path: ["bankName"], message: "A bank name applies to bank transfers." }
  )
  .refine(
    ({ lineItems, details }) =>
      lineItems.reduce((total, line) => total + line.unitCostCents * line.quantity, 0) +
        (details?.declaredVatCents ?? 0) <=
      2_000_000_000,
    { path: ["lineItems"], message: "The invoice amount is too large." }
  );

export const SupplierInvoiceRequestStatusSchema = z.object({
  request: z
    .object({
      recipient: z.string().email(),
      state: z.enum(["QUEUED", "SENT", "DELIVERY_RETRY", "EXPIRED", "SUBMITTED", "CANCELED"]),
      expiresAt: z.string().datetime(),
      vendorBillId: z.string().nullable(),
    })
    .nullable(),
  supplierEmail: z.string().email().nullable(),
  canRequest: z.boolean(),
});

export const SupplierInvoiceSubmissionSchema = z.object({
  submitted: z.literal(true),
  alreadySubmitted: z.literal(true).optional(),
});

export const SupplierInvoiceReviewSchema = z.discriminatedUnion("submitted", [
  SupplierInvoiceSubmissionSchema,
  z.object({
    submitted: z.literal(false),
    buyerName: z.string(),
    orderReference: z.string(),
    currency: z.string(),
    billingAddress: z.string().min(1).max(500).optional(),
    vatId: z.string().min(1).max(60).optional(),
    billingEmail: z.string().email().optional(),
    supplierName: z.string().optional(),
    lineItems: z.array(SuggestedOrderLineSchema),
  }),
]);

export type SubmitSupplierInvoiceInput = z.infer<typeof SubmitSupplierInvoiceSchema>;
export type SupplierInvoiceRequestStatus = z.infer<typeof SupplierInvoiceRequestStatusSchema>;
export type SupplierInvoiceReview = z.infer<typeof SupplierInvoiceReviewSchema>;
export type SupplierInvoiceSubmission = z.infer<typeof SupplierInvoiceSubmissionSchema>;
