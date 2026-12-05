import { z } from "zod";
import { SHIFTS_LIMITS, ShiftsExpectedVersionSchema, ShiftsLocalTimeSchema } from "./common.schema";

const name = z.string().trim().min(1).max(SHIFTS_LIMITS.nameMax);

/** Timezone-neutral weekly pattern line; applied in the target period's timezone. */
export const ShiftTemplateEntryInputSchema = z
  .object({
    dayOfWeek: z.number().int().min(0).max(6),
    startTime: ShiftsLocalTimeSchema,
    endTime: ShiftsLocalTimeSchema,
    label: z.string().trim().min(1).max(SHIFTS_LIMITS.shiftLabelMax),
    headcount: z.number().int().min(1).max(SHIFTS_LIMITS.templateHeadcountMax),
  })
  .strict()
  .refine((value) => value.startTime !== value.endTime, {
    message: "Start and end times must differ",
    path: ["endTime"],
  });

export const ShiftTemplateEntrySchema = z
  .object({
    id: z.string().uuid(),
    dayOfWeek: z.number().int().min(0).max(6),
    startTime: ShiftsLocalTimeSchema,
    endTime: ShiftsLocalTimeSchema,
    label: z.string().trim().min(1).max(SHIFTS_LIMITS.shiftLabelMax),
    headcount: z.number().int().min(1).max(SHIFTS_LIMITS.templateHeadcountMax),
  })
  .strict();

export const ShiftTemplateSchema = z
  .object({
    id: z.string().uuid(),
    name,
    version: z.number().int().positive(),
    entries: z.array(ShiftTemplateEntrySchema).max(SHIFTS_LIMITS.templateEntries),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    archivedAt: z.string().datetime().nullable(),
  })
  .strict();

const entries = z.array(ShiftTemplateEntryInputSchema).min(1).max(SHIFTS_LIMITS.templateEntries);
export const CreateShiftTemplateSchema = z.object({ name, entries }).strict();
export const UpdateShiftTemplateSchema = z
  .object({ version: ShiftsExpectedVersionSchema, name, entries })
  .strict();
export const ArchiveShiftTemplateSchema = z
  .object({ version: ShiftsExpectedVersionSchema })
  .strict();
/** Adds open shifts for every matching civil day of the period; existing shifts are kept. */
export const ApplyShiftTemplateSchema = z
  .object({
    version: ShiftsExpectedVersionSchema,
    templateId: z.string().uuid(),
    templateVersion: ShiftsExpectedVersionSchema,
  })
  .strict();
export const ListShiftTemplatesQuerySchema = z
  .object({ archived: z.enum(["active", "archived", "all"]).default("active") })
  .strict();
export const ShiftTemplateListSchema = z
  .object({ items: z.array(ShiftTemplateSchema), canManage: z.boolean() })
  .strict();

export type ShiftTemplateEntryInput = z.infer<typeof ShiftTemplateEntryInputSchema>;
export type ShiftTemplateEntry = z.infer<typeof ShiftTemplateEntrySchema>;
export type ShiftTemplate = z.infer<typeof ShiftTemplateSchema>;
export type CreateShiftTemplate = z.infer<typeof CreateShiftTemplateSchema>;
export type UpdateShiftTemplate = z.infer<typeof UpdateShiftTemplateSchema>;
export type ApplyShiftTemplate = z.infer<typeof ApplyShiftTemplateSchema>;
export type ShiftTemplateList = z.infer<typeof ShiftTemplateListSchema>;
