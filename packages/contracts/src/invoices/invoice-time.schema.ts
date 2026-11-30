import { z } from "zod";
import { localDateSchema, utcInstantSchema } from "../shared/local-date.schema";

const recordId = z.string().min(1).max(100);
const description = z.string().trim().max(200);
const duration = z.number().int().positive().max(2_147_483_647);
const hourlyRateCents = z.number().int().positive().max(2_147_483_647);
const currency = z.string().regex(/^[A-Z]{3}$/);
const revision = z.number().int().nonnegative();

export const InvoiceTimeMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const InvoiceTimeProjectSchema = z.object({
  id: recordId,
  name: description.min(1),
  customerPartyId: recordId,
  customerName: z.string(),
  hourlyRateCents,
  currency,
});

export const InvoiceTimeEntrySchema = z.object({
  id: recordId,
  projectId: recordId,
  workDate: localDateSchema,
  description,
  durationSeconds: duration,
  revision,
  invoiceId: recordId.nullable(),
});

export const InvoiceTimeTimerSchema = z.object({
  id: recordId,
  projectId: recordId,
  startedAt: utcInstantSchema,
  workDate: localDateSchema,
});

export const InvoiceTimeCommandSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("create-project"),
    name: description.min(1),
    customerPartyId: recordId,
    hourlyRateCents,
    currency,
  }),
  z.object({ kind: z.literal("start"), projectId: recordId }),
  z.object({ kind: z.literal("stop"), timerId: recordId }),
  z.object({
    kind: z.literal("add-entry"),
    projectId: recordId,
    workDate: localDateSchema,
    description,
    durationSeconds: duration,
  }),
  z.object({
    kind: z.literal("edit-entry"),
    entryId: recordId,
    month: InvoiceTimeMonthSchema,
    revision,
    projectId: recordId,
    description,
    durationSeconds: duration,
  }),
  z.object({
    kind: z.literal("create-draft"),
    month: InvoiceTimeMonthSchema,
    customerPartyId: recordId,
    currency,
    version: z.string().regex(/^[a-f0-9]{64}$/),
  }),
]);

export type InvoiceTimeProject = Required<z.infer<typeof InvoiceTimeProjectSchema>>;
export type InvoiceTimeEntry = Required<z.infer<typeof InvoiceTimeEntrySchema>>;
export type InvoiceTimeTimer = Required<z.infer<typeof InvoiceTimeTimerSchema>>;
export type InvoiceTimeCommand = Required<z.infer<typeof InvoiceTimeCommandSchema>>;

export type InvoiceTimePreview = {
  customerPartyId: string;
  customerName: string;
  currency: string;
  version: string;
  entryIds: string[];
  lines: {
    projectId: string;
    name: string;
    durationSeconds: number;
    hourlyRateCents: number;
    subtotalCents: number;
  }[];
  subtotalCents: number;
};

export type InvoiceTimeState = {
  today: string;
  month: string;
  projects: InvoiceTimeProject[];
  entries: InvoiceTimeEntry[];
  timer: InvoiceTimeTimer | null;
  lastProjectId: string | null;
  previews: InvoiceTimePreview[];
};

export type InvoiceTimeCommandResult = { projectId?: string; invoiceId?: string };
