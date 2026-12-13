import { z } from "zod";
import {
  ASSETS_LIMITS,
  AssetIdentifierSchema,
  AssetsExpectedVersionSchema,
  AssetsLocalDateSchema,
} from "./common.schema";

/** Physical condition as last recorded by an authorized user. Not a valuation. */
export const EquipmentConditionSchema = z.enum(["NEW", "GOOD", "FAIR", "DAMAGED", "UNUSABLE"]);
/** Operational lifecycle. Archival is separate and never deletes the record. */
export const EquipmentLifecycleStatusSchema = z.enum([
  "IN_SERVICE",
  "IN_REPAIR",
  "LOST",
  "RETIRED",
]);

const optionalText = (max: number) => z.string().trim().min(1).max(max).nullable();

const equipmentFields = {
  /** Workspace-unique label printed on or attached to the item. */
  assetTag: AssetIdentifierSchema,
  /** Manufacturer serial number; workspace-unique when present. */
  serialNumber: AssetIdentifierSchema.nullable(),
  name: z.string().trim().min(1).max(ASSETS_LIMITS.nameMax),
  category: optionalText(ASSETS_LIMITS.categoryMax),
  description: optionalText(ASSETS_LIMITS.descriptionMax),
  /** Free-text place where the item is kept. Not an Inventory stock location. */
  location: optionalText(ASSETS_LIMITS.locationMax),
  condition: EquipmentConditionSchema,
  status: EquipmentLifecycleStatusSchema,
  warrantyStartDate: AssetsLocalDateSchema.nullable(),
  warrantyEndDate: AssetsLocalDateSchema.nullable(),
  warrantyNote: optionalText(ASSETS_LIMITS.noteMax),
};

export const MAX_EQUIPMENT_DOCUMENT_BYTES = 1024 * 1024;
const equipmentDocumentUpload = {
  filename: z
    .string()
    .trim()
    .min(1)
    .max(180)
    .regex(/^[^\p{Cc}/\\]+$/u),
  contentType: z.enum(["application/pdf", "image/png", "image/jpeg"]),
  base64: z
    .string()
    .min(4)
    .max(4 * Math.ceil(MAX_EQUIPMENT_DOCUMENT_BYTES / 3))
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
};
/** A warranty card, handover sheet or photo kept with the equipment record. */
export const EquipmentDocumentSchema = z
  .object({
    documentId: z.string(),
    filename: z.string(),
    contentType: equipmentDocumentUpload.contentType,
    sizeBytes: z.number().int().positive(),
    createdAt: z.string().datetime(),
  })
  .strict();

const warrantyOrder = (value: {
  warrantyStartDate?: string | null;
  warrantyEndDate?: string | null;
}) =>
  !value.warrantyStartDate ||
  !value.warrantyEndDate ||
  value.warrantyStartDate <= value.warrantyEndDate;
const warrantyOrderIssue = {
  message: "The warranty must start on or before its end date",
  path: ["warrantyEndDate"],
};

export const EquipmentSchema = z
  .object({
    id: z.string().uuid(),
    version: z.number().int().positive(),
    ...equipmentFields,
    /** Private files stored by Documents; downloads are re-authorized on every request. */
    documents: z.array(EquipmentDocumentSchema).max(ASSETS_LIMITS.documentsPerEquipment),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    archivedAt: z.string().datetime().nullable(),
  })
  .strict();

export const EquipmentAccessSchema = z
  .object({
    canManage: z.boolean(),
    canReadCustody: z.boolean(),
    canManageCustody: z.boolean(),
  })
  .strict();
export const EquipmentViewSchema = EquipmentSchema.extend({
  /** Whether someone currently holds the item. Who holds it needs the custody permission. */
  held: z.boolean(),
  access: EquipmentAccessSchema,
});

export const CreateEquipmentSchema = z
  .object({
    assetTag: equipmentFields.assetTag,
    serialNumber: equipmentFields.serialNumber.default(null),
    name: equipmentFields.name,
    category: equipmentFields.category.default(null),
    description: equipmentFields.description.default(null),
    location: equipmentFields.location.default(null),
    condition: equipmentFields.condition.default("GOOD"),
    status: equipmentFields.status.default("IN_SERVICE"),
    warrantyStartDate: equipmentFields.warrantyStartDate.default(null),
    warrantyEndDate: equipmentFields.warrantyEndDate.default(null),
    warrantyNote: equipmentFields.warrantyNote.default(null),
  })
  .strict()
  .refine(warrantyOrder, warrantyOrderIssue);

/** Full replacement of the editable fields at the expected version. */
export const UpdateEquipmentSchema = z
  .object({ version: AssetsExpectedVersionSchema, ...equipmentFields })
  .strict()
  .refine(warrantyOrder, warrantyOrderIssue);

export const EquipmentVersionCommandSchema = z
  .object({ version: AssetsExpectedVersionSchema })
  .strict();
export const UploadEquipmentDocumentSchema = z
  .object({ version: AssetsExpectedVersionSchema, ...equipmentDocumentUpload })
  .strict();

export const EquipmentArchiveFilterSchema = z.enum(["active", "archived", "all"]);
export const ListEquipmentQuerySchema = z
  .object({
    /** Matches asset tag, serial number, name, category or location. */
    q: z.string().trim().max(ASSETS_LIMITS.nameMax).optional(),
    archived: EquipmentArchiveFilterSchema.default("active"),
    status: EquipmentLifecycleStatusSchema.optional(),
    condition: EquipmentConditionSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(ASSETS_LIMITS.pageSizeMax).default(25),
  })
  .strict();
export const EquipmentListSchema = z
  .object({
    items: z.array(EquipmentSchema),
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    access: EquipmentAccessSchema,
  })
  .strict();

/** Exact identifier lookup for typing a tag or serial number by hand. */
const EquipmentIdentifierKindSchema = z.enum(["assetTag", "serialNumber"]);
export type EquipmentIdentifierKind = z.infer<typeof EquipmentIdentifierKindSchema>;

export const LookupEquipmentQuerySchema = z
  .object({ identifier: AssetIdentifierSchema, kind: EquipmentIdentifierKindSchema.optional() })
  .strict();
export const EquipmentLookupSchema = z
  .object({
    match: EquipmentSchema.nullable(),
    matchedOn: EquipmentIdentifierKindSchema.nullable(),
  })
  .strict();

/** Fields whose changes are kept in the insert-only history. */
export const EquipmentTrackedFieldSchema = z.enum([
  "assetTag",
  "serialNumber",
  "name",
  "category",
  "description",
  "location",
  "condition",
  "status",
  "warrantyStartDate",
  "warrantyEndDate",
  "warrantyNote",
]);
export const EquipmentHistoryEntrySchema = z
  .object({
    equipmentId: z.string().uuid(),
    /** The record version this entry produced. */
    version: z.number().int().positive(),
    kind: z.enum([
      "CREATED",
      "UPDATED",
      "ARCHIVED",
      "RESTORED",
      "DOCUMENT_ADDED",
      "DOCUMENT_REMOVED",
    ]),
    at: z.string().datetime(),
    actorUserId: z.string().min(1),
    changes: z.array(
      z
        .object({
          field: EquipmentTrackedFieldSchema,
          from: z.string().nullable(),
          to: z.string().nullable(),
        })
        .strict()
    ),
    documentId: z.string().nullable(),
  })
  .strict();
/** Newest first. */
export const EquipmentHistorySchema = z
  .object({ items: z.array(EquipmentHistoryEntrySchema) })
  .strict();

export type EquipmentCondition = z.infer<typeof EquipmentConditionSchema>;
export type EquipmentLifecycleStatus = z.infer<typeof EquipmentLifecycleStatusSchema>;
export type Equipment = z.infer<typeof EquipmentSchema>;
export type EquipmentAccess = z.infer<typeof EquipmentAccessSchema>;
export type EquipmentView = z.infer<typeof EquipmentViewSchema>;
export type CreateEquipment = z.infer<typeof CreateEquipmentSchema>;
export type UpdateEquipment = z.infer<typeof UpdateEquipmentSchema>;
export type ListEquipmentQuery = z.infer<typeof ListEquipmentQuerySchema>;
export type EquipmentList = z.infer<typeof EquipmentListSchema>;
export type EquipmentLookup = z.infer<typeof EquipmentLookupSchema>;
export type EquipmentTrackedField = z.infer<typeof EquipmentTrackedFieldSchema>;
export type EquipmentHistoryEntry = z.infer<typeof EquipmentHistoryEntrySchema>;
export type EquipmentHistory = z.infer<typeof EquipmentHistorySchema>;
export type EquipmentDocument = z.infer<typeof EquipmentDocumentSchema>;
