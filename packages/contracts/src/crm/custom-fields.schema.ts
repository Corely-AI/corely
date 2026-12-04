import { z } from "zod";
import { CustomFieldDefinitionSchema } from "../common/customization/custom-field";
import { CrmRecordKindSchema } from "./record-kind.schema";
export const CrmFieldTargetSchema = z
  .object({
    type: CrmRecordKindSchema,
    id: z.string().min(1).max(200),
  })
  .strict();
export type CrmFieldTarget = z.infer<typeof CrmFieldTargetSchema>;
export const CrmFieldDefinitionSchema = CustomFieldDefinitionSchema.omit({ tenantId: true }).extend(
  {
    key: z.string().min(1).max(80),
    label: z.string().min(1).max(120),
    description: z.string().max(1000).optional(),
    options: z
      .array(z.union([z.string().max(200), z.number().finite(), z.boolean()]))
      .max(100)
      .optional(),
  }
);
export const CrmFieldSnapshotSchema = z
  .object({
    target: CrmFieldTargetSchema,
    version: z.string().regex(/^[a-f0-9]{64}$/),
    definitions: z.array(CrmFieldDefinitionSchema).max(50),
    values: z.record(z.string().max(200), z.unknown()),
  })
  .strict();
export type CrmFieldSnapshot = z.infer<typeof CrmFieldSnapshotSchema>;
export const SetCrmFieldsSchema = z
  .object({
    expectedVersion: CrmFieldSnapshotSchema.shape.version,
    values: z
      .record(z.string().max(200), z.unknown())
      .refine(
        (value) => Object.keys(value).length <= 50 && JSON.stringify(value).length <= 16384,
        "Custom fields exceed the value limit"
      ),
    idempotencyKey: z.string().min(1).max(200),
  })
  .strict();
export type SetCrmFields = z.infer<typeof SetCrmFieldsSchema>;
export const CrmFieldsChangedFactSchema = z
  .object({
    workspaceId: z.string().min(1),
    userId: z.string().min(1),
    target: CrmFieldTargetSchema,
    version: CrmFieldSnapshotSchema.shape.version,
  })
  .strict();
