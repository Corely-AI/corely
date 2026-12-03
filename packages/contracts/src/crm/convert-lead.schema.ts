import { z } from "zod";
import { DealDtoSchema } from "./deal.types";
import { PartyDtoSchema } from "./party.types";

export const ConvertLeadInputSchema = z.object({
  leadId: z.string(),
  dealTitle: z.string().optional(), // Defaults to Lead's name + " Deal"
  assignToUserId: z.string().optional(),

  // Select an existing identity without merging master records.
  existingPartyId: z.string().trim().min(1).optional(),
  existingCompanyId: z.string().trim().min(1).optional(),
  createNewContact: z.boolean().optional(),
});

export const ConvertLeadOutputSchema = z.object({
  deal: DealDtoSchema,
  contact: PartyDtoSchema,
  company: PartyDtoSchema.nullable(),
});

export type ConvertLeadInput = z.infer<typeof ConvertLeadInputSchema>;
export type ConvertLeadOutput = z.infer<typeof ConvertLeadOutputSchema>;
