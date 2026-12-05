import { z } from "zod";
import { VietnameseAccountingReportingProfileSchema } from "./vietnamese-accounting-profile";

export const AccountingSettingsDtoSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  baseCurrency: z.string(),
  fiscalYearStartMonthDay: z.string(), // Format: "MM-DD" e.g., "01-01" for January 1
  periodLockingEnabled: z.boolean(),
  entryNumberPrefix: z.string(),
  nextEntryNumber: z.number().int().positive(),
  reportingProfile: VietnameseAccountingReportingProfileSchema.optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type AccountingSettingsDto = z.infer<typeof AccountingSettingsDtoSchema>;
