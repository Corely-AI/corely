import { z } from "zod";

export const SheetSourceSchema = z
  .object({
    kind: z.enum(["vendor-bill", "expense", "expense-claim"]),
    id: z.string().regex(/^[A-Za-z0-9._:-]{1,160}$/),
  })
  .strict();
export type SheetSource = z.infer<typeof SheetSourceSchema>;

export const WorkbookIdSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{1,160}$/);
export const SheetDigestSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const SheetCellSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export const SheetColumnSchema = z.number().int().min(0).max(199);
export const RegisterFields = [
  "type",
  "category",
  "reference",
  "received",
  "amount",
  "currency",
  "status",
  "link",
] as const;
export type RegisterField = (typeof RegisterFields)[number];
export const SheetMappingSchema = z
  .object({
    type: SheetColumnSchema,
    category: SheetColumnSchema,
    reference: SheetColumnSchema,
    received: SheetColumnSchema,
    amount: SheetColumnSchema,
    currency: SheetColumnSchema,
    status: SheetColumnSchema,
    link: SheetColumnSchema.nullable(),
  })
  .strict()
  .refine((mapping) => {
    const columns = Object.values(mapping).filter((value) => value !== null);
    return new Set(columns).size === columns.length;
  }, "Each field must use a different column");

export const SheetLabelsSchema = z
  .object({
    approved: z.string().trim().min(1).max(60),
    posted: z.string().trim().min(1).max(60),
    paid: z.string().trim().min(1).max(60),
  })
  .strict();

export const RegisterBookSchema = z.object({
  id: WorkbookIdSchema,
  title: z.string(),
  tabs: z.array(z.object({ id: z.number().int().nonnegative(), name: z.string() })),
});
export const RegisterSheetInputSchema = z.object({
  workbookId: WorkbookIdSchema,
  tabId: z.number().int().nonnegative(),
  headerRow: z.number().int().min(1).max(1000),
});
export const RegisterSheetHeadersSchema = z.array(
  z.object({
    column: SheetColumnSchema,
    label: z.string(),
  })
);
export const SheetConfigureSchema = RegisterSheetInputSchema.extend({
  columns: SheetMappingSchema,
  labels: SheetLabelsSchema,
  expectedVersion: z.string().uuid().nullable(),
  headersVersion: SheetDigestSchema,
}).strict();
export const SheetRegisterMappingSchema = SheetConfigureSchema.omit({
  expectedVersion: true,
}).extend({
  version: z.string().uuid(),
  workbook: z.string(),
  tab: z.string(),
  headers: RegisterSheetHeadersSchema,
});
export const SheetSettingsSchema = z.object({
  available: z.boolean(),
  pickerAvailable: z.boolean(),
  connection: z.enum(["disconnected", "connected", "reconnect"]),
  account: z.string().nullable(),
  mapping: SheetRegisterMappingSchema.nullable(),
});

export const SheetRecordSchema = z.object({
  revision: SheetDigestSchema,
  outcome: z.enum(["pending", "published", "matched", "failed", "missing", "conflict"]),
  error: z.string().nullable(),
  url: z.string().url().nullable(),
  updatedAt: z.string().datetime(),
});
export const SheetPreviewSchema = z.object({
  source: SheetSourceSchema,
  register: z.string(),
  tab: z.string(),
  received: z.string(),
  snapshot: SheetDigestSchema,
  revision: SheetDigestSchema,
  values: z.array(
    z.object({ field: z.enum(RegisterFields), header: z.string(), value: SheetCellSchema })
  ),
  candidates: z.array(
    z.object({
      row: z.number().int().positive(),
      signature: SheetDigestSchema,
      values: z.array(SheetCellSchema),
    })
  ),
  state: z.enum(["append", "match", "published", "corrected", "missing", "conflict"]),
  record: SheetRecordSchema.nullable(),
});
export const SheetPublishSchema = z
  .object({
    snapshot: SheetDigestSchema,
    action: z.enum(["append", "match", "correction"]),
    candidate: z
      .object({ row: z.number().int().positive(), signature: SheetDigestSchema })
      .optional(),
  })
  .strict();

export type SheetRegisterMapping = z.infer<typeof SheetRegisterMappingSchema>;
export type SheetSettings = z.infer<typeof SheetSettingsSchema>;
export type SheetPreview = z.infer<typeof SheetPreviewSchema>;
export type SheetRecord = z.infer<typeof SheetRecordSchema>;
