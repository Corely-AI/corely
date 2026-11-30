import { z } from "zod";
import { localDateSchema, utcInstantSchema } from "../shared/local-date.schema";
import { TaxBreakdownDtoSchema } from "../tax/tax.types";

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);

export const InvoiceAccountantExportQuerySchema = z.object({
  format: z.literal("zip").default("zip"),
});

export const InvoiceAccountantManifestSchema = z.object({
  formatVersion: z.literal(1),
  purpose: z.literal("MANUAL_ACCOUNTANT_REVIEW"),
  jurisdiction: z.literal("DE"),
  sourceVersion: sha256,
  invoice: z.object({
    id: z.string().min(1),
    number: z.string().min(1),
    currency: z.literal("EUR"),
    invoiceDate: localDateSchema.nullable(),
    issuedAt: utcInstantSchema,
    canceled: z.boolean(),
    correctsInvoiceId: z.string().min(1).nullable(),
    lines: z
      .array(
        z.object({
          id: z.string().min(1),
          description: z.string().min(1),
          quantity: z.number().positive(),
          unitPriceCents: z.number().int().nonnegative(),
          calculatedNetAmountCents: z.number().int().nonnegative().optional(),
        })
      )
      .min(1),
    tax: TaxBreakdownDtoSchema,
  }),
  original: z.object({
    filename: z.literal("invoice.pdf"),
    documentId: z.string().min(1),
    fileId: z.string().min(1),
    sizeBytes: z.number().int().positive(),
    sha256,
    checksumOrigin: z.enum(["VERIFIED_AT_RENDER", "CAPTURED_AT_EXPORT"]),
  }),
});

export type InvoiceAccountantManifest = z.infer<typeof InvoiceAccountantManifestSchema>;

export const invoiceAccountantExportFilename = (invoiceNumber: string): string => {
  const safeNumber = invoiceNumber.replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 64);
  return `invoice-${safeNumber || "record"}-accountant.zip`;
};
