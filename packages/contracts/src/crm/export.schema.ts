import { z } from "zod";
import { CrmRecordKindSchema } from "./record-kind.schema";
import { DealTableStateSchema } from "./deal-table.schema";
import { LeadStatusSchema } from "./lead.types";

export const CRM_EXPORT_MAX_ROWS = 1000;
export const CRM_EXPORT_MAX_BYTES = 2 * 1024 * 1024;
export const CRM_EXPORT_RETENTION_HOURS = 24;

export const CrmPersonExportFieldSchema = z.enum([
  "recordId",
  "displayName",
  "firstName",
  "lastName",
  "email",
  "phone",
  "jobTitle",
  "website",
  "lifecycleStatus",
  "createdAt",
  "updatedAt",
]);
export const CrmCompanyExportFieldSchema = z.enum([
  "recordId",
  "displayName",
  "organizationName",
  "email",
  "phone",
  "website",
  "industry",
  "lifecycleStatus",
  "createdAt",
  "updatedAt",
]);
export const CrmLeadExportFieldSchema = z.enum([
  "recordId",
  "firstName",
  "lastName",
  "companyName",
  "email",
  "phone",
  "source",
  "status",
  "ownerUserId",
  "createdAt",
  "updatedAt",
]);
export const CrmDealExportFieldSchema = z.enum([
  "recordId",
  "title",
  "partyId",
  "companyId",
  "pipelineId",
  "stageId",
  "status",
  "amount",
  "currency",
  "probability",
  "expectedCloseDate",
  "ownerUserId",
  "createdAt",
  "updatedAt",
]);
export const CrmExportFieldSchema = z.union([
  CrmPersonExportFieldSchema,
  CrmCompanyExportFieldSchema,
  CrmLeadExportFieldSchema,
  CrmDealExportFieldSchema,
]);
export type CrmExportField = z.infer<typeof CrmExportFieldSchema>;
export const CrmExportMetadataSchema = z
  .object({
    object: CrmRecordKindSchema,
    fields: z.array(CrmExportFieldSchema).min(1).max(20),
    maxRows: z.literal(CRM_EXPORT_MAX_ROWS),
    maxBytes: z.literal(CRM_EXPORT_MAX_BYTES),
    retentionHours: z.literal(CRM_EXPORT_RETENTION_HOURS),
  })
  .strict();
export type CrmExportMetadata = z.infer<typeof CrmExportMetadataSchema>;

function fieldSet<T extends [string, ...string[]]>(schema: z.ZodEnum<T>) {
  return z
    .array(schema)
    .min(1)
    .max(schema.options.length)
    .refine((fields) => new Set(fields).size === fields.length, "Choose distinct fields");
}

export const CrmDealExportSourceSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("CURRENT"), state: DealTableStateSchema }).strict(),
  z
    .object({
      mode: z.literal("SAVED_VIEW"),
      id: z.string().uuid(),
      visibility: z.enum(["PERSONAL", "SHARED"]),
      expectedVersion: z.number().int().positive(),
    })
    .strict(),
]);
export const CrmIdentityExportFilterSchema = z
  .object({
    q: z.string().trim().max(200).optional(),
    includeArchived: z.boolean().default(false),
  })
  .strict();
export const CrmLeadExportFilterSchema = z
  .object({
    status: LeadStatusSchema.optional(),
    includeClosed: z.boolean().optional(),
  })
  .strict();
export const CrmExportQuerySchema = z.discriminatedUnion("object", [
  z
    .object({
      object: z.literal("PEOPLE"),
      fields: fieldSet(CrmPersonExportFieldSchema),
      filter: CrmIdentityExportFilterSchema,
    })
    .strict(),
  z
    .object({
      object: z.literal("COMPANIES"),
      fields: fieldSet(CrmCompanyExportFieldSchema),
      filter: CrmIdentityExportFilterSchema,
    })
    .strict(),
  z
    .object({
      object: z.literal("LEADS"),
      fields: fieldSet(CrmLeadExportFieldSchema),
      filter: CrmLeadExportFilterSchema,
    })
    .strict(),
  z
    .object({
      object: z.literal("DEALS"),
      fields: fieldSet(CrmDealExportFieldSchema),
      source: CrmDealExportSourceSchema,
    })
    .strict(),
]);
export type CrmExportQuery = z.infer<typeof CrmExportQuerySchema>;
export const CreateCrmExportSchema = z
  .object({
    query: CrmExportQuerySchema,
    idempotencyKey: z.string().min(1).max(200),
  })
  .strict();
export type CreateCrmExport = z.infer<typeof CreateCrmExportSchema>;
export const CrmExportCommandSchema = z
  .object({
    idempotencyKey: z.string().min(1).max(200),
  })
  .strict();
export const CrmExportReasonSchema = z.enum([
  "ACCESS",
  "LIMIT",
  "QUERY_CHANGED",
  "RECORDS_CHANGED",
  "FILE_UNAVAILABLE",
]);
export const CrmExportJobSchema = z
  .object({
    id: z.string().uuid(),
    object: CrmRecordKindSchema,
    query: CrmExportQuerySchema.nullable(),
    status: z.enum(["QUEUED", "COMPLETED", "BLOCKED", "CANCELED", "EXPIRED"]),
    version: z.number().int().positive(),
    rowCount: z.number().int().min(0).max(CRM_EXPORT_MAX_ROWS).nullable(),
    byteCount: z.number().int().min(1).max(CRM_EXPORT_MAX_BYTES).nullable(),
    reason: CrmExportReasonSchema.nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    expiresAt: z.string().datetime(),
    canDownload: z.boolean(),
  })
  .strict();
export type CrmExportJob = z.infer<typeof CrmExportJobSchema>;
export const CrmExportDeliverySchema = z
  .object({
    workspaceId: z.string().min(1).max(200),
    jobId: z.string().uuid(),
    version: z.number().int().positive(),
  })
  .strict();
export type CrmExportDelivery = z.infer<typeof CrmExportDeliverySchema>;
export const CrmExportExpirationSchema = CrmExportDeliverySchema.omit({ version: true });
export const CrmExportFactSchema = CrmExportDeliverySchema.extend({
  object: CrmRecordKindSchema,
  rowCount: z.number().int().min(0).max(CRM_EXPORT_MAX_ROWS).nullable(),
  byteCount: z.number().int().min(1).max(CRM_EXPORT_MAX_BYTES).nullable(),
  reason: CrmExportReasonSchema.nullable(),
}).strict();
