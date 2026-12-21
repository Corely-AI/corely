import { z } from "zod";
import { DealDtoSchema } from "./deal.types";
import { PartyDtoSchema } from "./party.types";

export const ConvertLeadInputSchema = z.object({
  linkVersion: z.number().int().nonnegative().optional(),
  leadId: z.string(),
  createDeal: z.boolean().optional(),
  dealTitle: z.string().optional(), // Defaults to Lead's name + " Deal"
  assignToUserId: z.string().optional(),

  // Select an existing identity without merging master records.
  existingPartyId: z.string().trim().min(1).optional(),
  existingCompanyId: z.string().trim().min(1).optional(),
  createNewContact: z.boolean().optional(),
});

export const ConvertLeadOutputSchema = z.object({
  deal: DealDtoSchema.nullable(),
  contact: PartyDtoSchema,
  company: PartyDtoSchema.nullable(),
});

export type ConvertLeadInput = z.infer<typeof ConvertLeadInputSchema>;
export type ConvertLeadOutput = z.infer<typeof ConvertLeadOutputSchema>;
