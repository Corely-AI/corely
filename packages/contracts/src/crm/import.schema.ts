import { z } from "zod";
import { CustomFieldDefinitionSchema } from "../common/customization/custom-field";
import { CrmRecordKindSchema } from "./record-kind.schema";

export const CrmImportDestinationSchema = CrmRecordKindSchema;
export type CrmImportDestination = z.infer<typeof CrmImportDestinationSchema>;
export const CrmImportFieldSchema = z.enum([
  "recordId",
  "displayName",
  "firstName",
  "lastName",
  "organizationName",
  "email",
  "phone",
  "jobTitle",
  "department",
  "website",
  "industry",
  "vatId",
  "notes",
  "tags",
  "lifecycleStatus",
  "birthday",
  "companyName",
  "companyId",
  "partyId",
  "title",
  "currency",
  "amount",
  "probability",
  "expectedCloseDate",
  "stageId",
  "pipelineId",
]);
export type CrmImportField = z.infer<typeof CrmImportFieldSchema>;
export const CrmImportUploadSchema = z
  .object({
    destination: CrmImportDestinationSchema,
    fileName: z.string().trim().min(1).max(200),
    base64: z.string().min(1).max(1_398_104),
    delimiter: z.enum(["AUTO", ",", ";", "\t"]).default("AUTO"),
    idempotencyKey: z.string().min(1).max(128),
  })
  .strict();
export type CrmImportUpload = z.infer<typeof CrmImportUploadSchema>;
export const CrmImportMappingSchema = z
  .object({
    fields: z.record(CrmImportFieldSchema, z.number().int().min(0).max(49)),
    customFields: z.record(z.string().min(1).max(128), z.number().int().min(0).max(49)).default({}),
    match: z.enum(["NONE", "ID", "EMAIL", "PHONE", "DOMAIN"]),
    duplicates: z.enum(["SKIP", "UPDATE", "CREATE"]),
    decimalFormat: z.enum(["DOT", "COMMA"]).default("DOT"),
    dateFormat: z.enum(["ISO", "DMY", "MDY"]).default("ISO"),
  })
  .strict()
  .superRefine((value, ctx) => {
    const columns = [...Object.values(value.fields), ...Object.values(value.customFields)];
    if (columns.length > 50 || new Set(columns).size !== columns.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["fields"],
        message: "Map each column to one field, using at most 50 columns",
      });
    }
    if (value.duplicates === "UPDATE" && value.match === "NONE") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["match"],
        message: "Choose an explicit matching strategy before updating",
      });
    }
  });
export type CrmImportMapping = z.infer<typeof CrmImportMappingSchema>;
export const CrmImportConfigureSchema = z
  .object({
    mapping: CrmImportMappingSchema,
    idempotencyKey: z.string().min(1).max(128),
  })
  .strict();
export type CrmImportConfigure = z.infer<typeof CrmImportConfigureSchema>;
export const CrmImportConfirmSchema = z
  .object({
    previewToken: z.string().length(64),
    confirmed: z.literal(true),
    idempotencyKey: z.string().min(1).max(128),
  })
  .strict();
export type CrmImportConfirm = z.infer<typeof CrmImportConfirmSchema>;
export const CrmImportResumeSchema = z
  .object({ confirmed: z.literal(true), idempotencyKey: z.string().min(1).max(128) })
  .strict();
export const CrmImportBatchSchema = z
  .object({
    workspaceId: z.string().min(1),
    jobId: z.string().min(1),
    version: z.number().int().min(1).max(5),
    start: z.number().int().min(0).max(1000),
    phase: z.enum(["PREVIEW", "APPLY"]),
  })
  .strict();
export type CrmImportBatch = z.infer<typeof CrmImportBatchSchema>;
export const CrmImportExpirationSchema = z
  .object({ workspaceId: z.string().min(1), jobId: z.string().min(1) })
  .strict();
export const CrmImportCountsSchema = z.object({
  total: z.number().int(),
  processed: z.number().int(),
  created: z.number().int(),
  updated: z.number().int(),
  skipped: z.number().int(),
  errors: z.number().int(),
});
export const CrmImportStatusSchema = z.enum([
  "UPLOADING",
  "UPLOADED",
  "PREVIEW_QUEUED",
  "PREVIEWING",
  "READY",
  "QUEUED",
  "RUNNING",
  "COMPLETED",
  "CANCELED",
  "PARTIAL",
  "BLOCKED",
  "EXPIRED",
]);
export const CrmImportJobSchema = z.object({
  id: z.string(),
  destination: CrmImportDestinationSchema,
  fileName: z.string(),
  headers: z.array(z.string()),
  sample: z
    .array(z.array(z.string().max(200)))
    .max(5)
    .default([]),
  delimiter: z.enum([",", ";", "\t"]),
  status: CrmImportStatusSchema,
  version: z.number().int(),
  mapping: CrmImportMappingSchema.nullable(),
  counts: CrmImportCountsSchema,
  previewToken: z.string().nullable(),
  error: z.string().nullable(),
  createdAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  hasErrorReport: z.boolean(),
});
export type CrmImportJob = z.infer<typeof CrmImportJobSchema>;
export const CrmImportRowSchema = z.object({
  index: z.number().int(),
  action: z.enum(["CREATE", "UPDATE", "SKIP", "ERROR"]),
  status: z.enum(["PREVIEW", "CREATED", "UPDATED", "SKIPPED", "ERROR"]),
  customValues: z.record(z.string(), z.unknown()).default({}),
  values: z.record(
    z.string(),
    z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()])
  ),
  matchedId: z.string().nullable(),
  recordId: z.string().nullable(),
  errors: z.array(z.object({ field: z.string(), message: z.string() })),
  warnings: z.array(z.string()).default([]),
});
export type CrmImportRow = z.infer<typeof CrmImportRowSchema>;
export const CrmImportMetadataSchema = z.object({
  fields: z.array(CrmImportFieldSchema),
  customFields: z.array(CustomFieldDefinitionSchema),
});
export const CrmImportListSchema = z.object({ items: z.array(CrmImportJobSchema) });
export const CrmImportRowsSchema = z.object({
  items: z.array(CrmImportRowSchema),
  nextOffset: z.number().int().nullable(),
});
