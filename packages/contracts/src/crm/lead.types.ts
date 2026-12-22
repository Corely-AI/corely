import { z } from "zod";
import { utcInstantSchema } from "../shared/local-date.schema";

export const LeadStatusSchema = z.enum([
  "NEW",
  "CONTACTED",
  "CONNECTED",
  "QUALIFIED",
  "DISQUALIFIED",
  "CONVERTED",
]);
export type LeadStatus = z.infer<typeof LeadStatusSchema>;
export const CLOSED_LEAD_STATUSES = [
  "DISQUALIFIED",
  "CONVERTED",
] as const satisfies readonly LeadStatus[];

export const UpdateLeadStatusSchema = z
  .object({
    expectedStatus: LeadStatusSchema.exclude(["CONVERTED"]),
    status: LeadStatusSchema.exclude(["CONVERTED"]),
  })
  .strict();
export type UpdateLeadStatus = z.infer<typeof UpdateLeadStatusSchema>;

export const LeadSourceSchema = z.enum(["WEB_FORM", "MANUAL", "IMPORT", "REFERRAL", "OTHER"]);
export type LeadSource = z.infer<typeof LeadSourceSchema>;

export const LeadDtoSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  title: z.string().nullable().optional(),
  personId: z.string().nullable().optional(),
  companyId: z.string().nullable().optional(),
  linkVersion: z.number().optional(),
  source: LeadSourceSchema,
  status: LeadStatusSchema,
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  companyName: z.string().nullable(),
  email: z.string().email().nullable(),
  phone: z.string().nullable(),
  ownerUserId: z.string().nullable(),
  convertedDealId: z.string().nullable(),
  convertedPartyId: z.string().nullable(), // The primary linked Party
  convertedCompanyId: z.string().nullable().optional(),
  lastRepliedAt: utcInstantSchema.nullable(),
  notes: z.string().nullable(),
  createdAt: utcInstantSchema,
  updatedAt: utcInstantSchema,
});

export type LeadDto = z.infer<typeof LeadDtoSchema>;
export const CrmSalesHistorySchema = z.object({
  leads: z.array(
    LeadDtoSchema.pick({
      id: true,
      title: true,
      status: true,
      createdAt: true,
      firstName: true,
      lastName: true,
      companyName: true,
      convertedDealId: true,
    })
  ),
  deals: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      status: z.string(),
      createdAt: utcInstantSchema,
      amountCents: z.number().nullable(),
      currency: z.string(),
    })
  ),
});
export type CrmSalesHistory = z.infer<typeof CrmSalesHistorySchema>;
export type LeadDTO = LeadDto;

export const LeadBoardSignalsSchema = z.object({
  canReadFollowUps: z.boolean(),
  followUps: z.array(z.object({ leadId: z.string(), dueAt: utcInstantSchema.nullable() })),
  outreach: z.array(
    z.discriminatedUnion("kind", [
      z.object({
        leadId: z.string(),
        kind: z.literal("contact"),
        at: utcInstantSchema,
        awaitingReply: z.boolean(),
      }),
      z.object({ leadId: z.string(), kind: z.literal("reply"), at: utcInstantSchema }),
    ])
  ),
});
export type LeadBoardSignals = z.infer<typeof LeadBoardSignalsSchema>;
