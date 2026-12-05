import { z } from "zod";
import { localDateSchema } from "../shared/local-date.schema";
import { LineDirectionSchema, SourceTypeSchema } from "./enums";
import { VietnameseAccountingReportingProfileSchema } from "./vietnamese-accounting-profile";

export const VIETNAMESE_PERIOD_REPORT_VERSION = "TT133-service-close-2026-v1" as const;
const amount = z.string().regex(/^-?(?:0|[1-9]\d*)$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const balanceColumns = {
  openingDebit: amount,
  openingCredit: amount,
  periodDebit: amount,
  periodCredit: amount,
  closingDebit: amount,
  closingCredit: amount,
};

const disclosureSchema = z.object({
  topic: z.enum(["OPERATIONS", "ACCOUNTING_POLICIES", "STATEMENT_DETAILS", "OTHER"]),
  notes: z.string().trim().min(1).max(4000),
  sourceReference: z.string().trim().min(1).max(250).optional(),
});

export const FinalizeVietnamesePeriodReportInputSchema = z.object({
  reviewedCloseAt: z.string().datetime(),
  reviewedReportHash: digest,
  accountantConfirmed: z.literal(true),
  disclosures: z.array(disclosureSchema).min(1).max(20),
});
export type FinalizeVietnamesePeriodReportInput = z.infer<
  typeof FinalizeVietnamesePeriodReportInputSchema
>;

const journalLineSchema = z.object({
  entryId: z.string(),
  lineId: z.string(),
  entryNumber: z.string(),
  date: localDateSchema,
  memo: z.string(),
  accountCode: z.string(),
  accountName: z.string(),
  direction: LineDirectionSchema,
  amount,
  sourceType: SourceTypeSchema.or(z.literal("CashEntry")).nullable(),
  sourceId: z.string().nullable(),
  sourceReference: z.string().nullable(),
  partyId: z.string().nullable(),
});

const statementLine = z.object({
  code: z.string(),
  label: z.string(),
  current: amount,
  comparative: amount.nullable(),
});

export const VietnamesePeriodReportSchema = z.object({
  version: z.literal(VIETNAMESE_PERIOD_REPORT_VERSION),
  profile: VietnameseAccountingReportingProfileSchema,
  currency: z.literal("VND"),
  period: z.object({
    id: z.string(),
    name: z.string(),
    fromDate: localDateSchema,
    toDate: localDateSchema,
    closedAt: z.string().datetime(),
  }),
  journal: z.array(journalLineSchema),
  generalLedger: z.array(journalLineSchema.extend({ runningBalance: amount })),
  trialBalance: z.array(
    z.object({ accountCode: z.string(), accountName: z.string(), ...balanceColumns })
  ),
  counterparties: z.array(
    z.object({
      partyId: z.string().nullable(),
      role: z.enum(["CUSTOMER", "SUPPLIER"]),
      ...balanceColumns,
      sourceEntryIds: z.array(z.string()),
    })
  ),
  statements: z.object({
    "B01a-DNN": z.array(statementLine),
    "B02-DNN": z.array(statementLine),
  }),
  reviewIssues: z.array(
    z.object({
      kind: z.enum([
        "UNMAPPED_ACCOUNT",
        "MISSING_PARTY",
        "COMPARATIVE_MISSING",
        "UNEXPECTED_ACCOUNT_BALANCE",
      ]),
      reference: z.string(),
    })
  ),
});

export type VietnamesePeriodReport = z.infer<typeof VietnamesePeriodReportSchema>;

export const VietnamesePeriodExportMetadataSchema = z.object({
  id: digest,
  periodId: z.string(),
  documentHash: digest,
  createdAt: z.string().datetime(),
  createdBy: z.string(),
});
export type VietnamesePeriodExportMetadata = z.infer<typeof VietnamesePeriodExportMetadataSchema>;

export const VietnamesePeriodReportViewSchema = z.object({
  report: VietnamesePeriodReportSchema.nullable(),
  reportHash: digest.nullable(),
  reportUnavailable: z.literal(true).optional(),
  exports: z.array(VietnamesePeriodExportMetadataSchema),
});
export type VietnamesePeriodReportView = z.infer<typeof VietnamesePeriodReportViewSchema>;

export const VietnamesePeriodExportSchema = z.object({
  metadata: VietnamesePeriodExportMetadataSchema,
  report: VietnamesePeriodReportSchema,
  disclosures: z.array(disclosureSchema),
});
export type VietnamesePeriodExport = z.infer<typeof VietnamesePeriodExportSchema>;

export const VietnamesePeriodReportArchiveSchema = z.object({
  id: z.string().uuid(),
  data: VietnamesePeriodReportSchema,
  disclosures: z.array(disclosureSchema),
  approvedBy: z.string(),
  approvedAt: z.string().datetime(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

export type VietnamesePeriodReportArchive = z.infer<typeof VietnamesePeriodReportArchiveSchema>;
