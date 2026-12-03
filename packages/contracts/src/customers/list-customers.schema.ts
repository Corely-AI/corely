import { z } from "zod";
import { CustomerDtoSchema } from "./customer.types";
import { PartyKindSchema, PartyRoleTypeSchema } from "../crm/party.types";

export const ListCustomersInputSchema = z.object({
  cursor: z.string().optional(),
  pageSize: z.number().int().positive().max(200).optional(),
  includeArchived: z.boolean().optional(),
  role: PartyRoleTypeSchema.optional(),
  q: z.string().trim().max(200).optional(),
  kind: PartyKindSchema.optional(),
  sort: z.enum(["newest", "name"]).optional(),
});

export const ListCustomersOutputSchema = z.object({
  items: z.array(CustomerDtoSchema),
  nextCursor: z.string().nullable().optional(),
});

export type ListCustomersInput = z.infer<typeof ListCustomersInputSchema>;
export type ListCustomersOutput = z.infer<typeof ListCustomersOutputSchema>;
