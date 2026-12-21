import { z } from "zod";
import { LeadStatusSchema, LeadSourceSchema, LeadDtoSchema } from "./lead.types";

const fields = {
  title: z.string().trim().min(1).max(200).nullable().optional(),
  personId: z.string().trim().min(1).nullable().optional(),
  companyId: z.string().trim().min(1).nullable().optional(),
};
export const UpdateLeadLinksSchema = z
  .object(fields)
  .required({ title: true })
  .extend({ linkVersion: z.number().int().nonnegative(), idempotencyKey: z.string().uuid() });
export type UpdateLeadLinks = z.infer<typeof UpdateLeadLinksSchema>;
export const CreateLeadInputSchema = z.object({
  ...fields,
  idempotencyKey: z.string().uuid().optional(),
  source: LeadSourceSchema.default("MANUAL"),
  status: LeadStatusSchema.default("NEW"),
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  companyName: z.string().optional(),
  email: z.string().email().optional(),
  phone: z.string().optional(),
  ownerUserId: z.string().optional(),
  notes: z.string().optional(),
});

export const CreateLeadOutputSchema = z.object({
  lead: LeadDtoSchema,
});

export type CreateLeadInput = z.infer<typeof CreateLeadInputSchema>;
export type CreateLeadOutput = z.infer<typeof CreateLeadOutputSchema>;
