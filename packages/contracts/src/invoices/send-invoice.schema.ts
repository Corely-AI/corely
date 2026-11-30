import { z } from "zod";

export const InvoiceEmailDeliveryStatusSchema = z.enum([
  "QUEUED",
  "SENT",
  "DELIVERED",
  "BOUNCED",
  "FAILED",
  "DELAYED",
]);

export const SendInvoiceInputSchema = z.object({
  invoiceId: z.string(),
  to: z.string().email(),
  cc: z.array(z.string().email()).optional(),
  bcc: z.array(z.string().email()).optional(),
  subject: z.string().optional(),
  message: z.string().optional(),
  attachPdf: z.boolean().default(true),
  idempotencyKey: z.string().optional(),
  locale: z.string().optional(),
  reminderDueCents: z.number().int().positive().optional(),
});

export const SendInvoiceOutputSchema = z.object({
  deliveryId: z.string(),
  status: InvoiceEmailDeliveryStatusSchema,
});

export type SendInvoiceInput = z.infer<typeof SendInvoiceInputSchema>;
export type SendInvoiceOutput = z.infer<typeof SendInvoiceOutputSchema>;
