import { z } from "zod";
import { OpenBukDaySchema } from "../booking/openbuk.schema";

const sourceId = z.string().uuid();
const version = z.string().datetime();
export const InvoiceAppointmentDaySchema = OpenBukDaySchema;

export const InvoiceAppointmentSourceSchema = z.object({
  id: sourceId,
  version,
  reference: z.string(),
  serviceName: z.string(),
  customerName: z.string(),
  startAt: z.string().datetime(),
  timezone: z.string(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  bookedPriceCents: z.number().int().nonnegative(),
  alreadyBilled: z.boolean(),
});
export type InvoiceAppointmentSource = z.infer<typeof InvoiceAppointmentSourceSchema>;
export type InvoiceAppointmentSources = {
  available: boolean;
  sources: InvoiceAppointmentSource[];
};

export const InvoiceAppointmentDraftSchema = z
  .object({
    version,
    customerPartyId: z.string().min(1).max(128),
    confirmedBillable: z.literal(true),
    description: z.string().trim().min(1).max(200),
    netAmountCents: z.number().int().positive().max(10000000),
  })
  .strict();
export type InvoiceAppointmentDraft = z.infer<typeof InvoiceAppointmentDraftSchema>;

export const InvoiceAppointmentParamsSchema = sourceId;
export const InvoiceAppointmentSuggestionInputSchema = z
  .object({ version, language: z.enum(["en", "de", "vi"]) })
  .strict();
export type InvoiceAppointmentSuggestionInput = z.infer<
  typeof InvoiceAppointmentSuggestionInputSchema
>;
export type InvoiceAppointmentSuggestion =
  | { status: "unavailable" }
  | { status: "suggested"; description: string; source: { id: string; version: string } };
