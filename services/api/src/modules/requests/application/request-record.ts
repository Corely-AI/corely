import { OperationalRequestSchema, type OperationalRequest } from "@corely/contracts";
import { z } from "zod";

export const OperationalRequestRecordSchema = OperationalRequestSchema.omit({
  canReadPolicy: true,
  actions: true,
  procedure: true,
  shiftChange: true,
  cashBookkeeping: true,
}).extend({
  cashDraft: z
    .object({
      id: z.string(),
      requestVersion: z.number().int().positive(),
      cashEntryId: z.string().optional(),
      journalEntryId: z.string().optional(),
    })
    .optional(),
  procedureId: z.string().uuid().nullable().default(null),
  requesterUserId: z.string(),
  requesterStaffId: z.string(),
  applicationAbsenceId: z.string().nullable().default(null),
  approval: z
    .object({
      policyId: z.string(),
      reviewerUserId: z.string(),
    })
    .nullable(),
});
export type OperationalRequestRecord = Omit<
  OperationalRequest,
  "canReadPolicy" | "actions" | "procedure" | "shiftChange" | "cashBookkeeping"
> & {
  cashDraft?: z.infer<typeof OperationalRequestRecordSchema>["cashDraft"];
  procedureId?: string | null;
  requesterUserId: string;
  requesterStaffId: string;
  applicationAbsenceId: string | null;
  approval: { policyId: string; reviewerUserId: string } | null;
};
