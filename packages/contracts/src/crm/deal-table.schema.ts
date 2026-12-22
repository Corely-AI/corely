import { z } from "zod";
import { DealStatusSchema } from "./deal.types";
import { DealPipelineIdSchema, DEFAULT_DEAL_PIPELINE_ID } from "./pipeline.types";

export const DealTableColumnSchema = z.enum([
  "title",
  "stageId",
  "status",
  "amountCents",
  "currency",
  "probability",
  "expectedCloseDate",
  "ownerUserId",
  "createdAt",
]);
export const DealSortFieldSchema = z.enum([
  "createdAt",
  "title",
  "amountCents",
  "expectedCloseDate",
]);
export const DealTableFiltersSchema = z
  .object({
    q: z.string().trim().max(200).optional(),
    status: DealStatusSchema.optional(),
    stageId: z.string().trim().min(1).max(100).optional(),
    ownerUserId: z.string().trim().min(1).max(100).optional(),
  })
  .strict();
export type DealTableFilters = z.infer<typeof DealTableFiltersSchema>;
export const DealTableStateSchema = z
  .object({
    schemaVersion: z.literal(1).default(1),
    pipelineId: DealPipelineIdSchema.default(DEFAULT_DEAL_PIPELINE_ID),
    filters: DealTableFiltersSchema.default({}),
    sortBy: DealSortFieldSchema.default("createdAt"),
    sortDirection: z.enum(["asc", "desc"]).default("desc"),
    columns: z
      .array(DealTableColumnSchema)
      .min(1)
      .max(9)
      .refine(
        (fields) => new Set(fields).size === fields.length && fields.includes("title"),
        "Choose distinct columns including title"
      )
      .default(["title", "stageId", "status", "amountCents", "currency", "expectedCloseDate"]),
  })
  .strict();

export const DealSavedViewSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().trim().min(1).max(80),
    visibility: z.enum(["PERSONAL", "SHARED"]),
    ownerUserId: z.string().min(1),
    version: z.number().int().positive(),
    state: DealTableStateSchema,
    updatedAt: z.string().datetime(),
  })
  .strict();
export const SaveDealViewSchema = DealSavedViewSchema.pick({
  id: true,
  name: true,
  visibility: true,
  state: true,
})
  .extend({
    expectedVersion: z.number().int().nonnegative(),
    idempotencyKey: z.string().min(1).max(128),
  })
  .strict();
export const DeleteDealViewSchema = SaveDealViewSchema.pick({
  visibility: true,
  expectedVersion: true,
  idempotencyKey: true,
}).strict();

const dateValue = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (value) =>
      !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value,
    "Use a valid calendar date"
  );
const editBase = {
  expectedVersion: z.number().int().nonnegative(),
  idempotencyKey: z.string().min(1).max(128),
};
export const EditDealCellSchema = z.discriminatedUnion("field", [
  z
    .object({ ...editBase, field: z.literal("title"), value: z.string().trim().min(1).max(300) })
    .strict(),
  z
    .object({
      ...editBase,
      field: z.literal("amountCents"),
      value: z.number().int().min(0).max(2_147_483_647).nullable(),
    })
    .strict(),
  z
    .object({
      ...editBase,
      field: z.literal("probability"),
      value: z.number().int().min(0).max(100).nullable(),
    })
    .strict(),
  z
    .object({ ...editBase, field: z.literal("expectedCloseDate"), value: dateValue.nullable() })
    .strict(),
]);
export type DealTableState = z.infer<typeof DealTableStateSchema>;
export type DealTableColumn = z.infer<typeof DealTableColumnSchema>;
export type DealSavedView = z.infer<typeof DealSavedViewSchema>;
export type SaveDealView = z.infer<typeof SaveDealViewSchema>;
export type DeleteDealView = z.infer<typeof DeleteDealViewSchema>;
export type EditDealCell = z.infer<typeof EditDealCellSchema>;
