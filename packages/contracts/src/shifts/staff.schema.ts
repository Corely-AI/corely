import { z } from "zod";
import { ShiftsStaffIdSchema } from "./common.schema";

/** Neutral People reference for roster planning: no contact, account or personnel fields. */
export const ShiftsStaffOptionSchema = z
  .object({
    id: ShiftsStaffIdSchema,
    displayName: z.string(),
    archived: z.boolean(),
  })
  .strict();
export const ShiftsStaffOptionListSchema = z
  .object({ items: z.array(ShiftsStaffOptionSchema) })
  .strict();

export type ShiftsStaffOption = z.infer<typeof ShiftsStaffOptionSchema>;
export type ShiftsStaffOptionList = z.infer<typeof ShiftsStaffOptionListSchema>;
