import { z } from "zod";

export const DriveFilingSourceKindSchema = z.enum(["vendor-bill", "expense", "expense-claim"]);
export type DriveFilingSourceKind = z.infer<typeof DriveFilingSourceKindSchema>;

export const DriveFilingSourceSchema = z
  .object({
    kind: DriveFilingSourceKindSchema,
    id: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(/^[A-Za-z0-9._:-]+$/),
  })
  .strict();
export type DriveFilingSource = z.infer<typeof DriveFilingSourceSchema>;

export const DriveFilingModeSchema = z.enum(["manual", "on-approval"]);
export const DriveFolderIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .regex(/^[A-Za-z0-9_-]+$/);
export const DriveFilingTemplateSchema = z.string().trim().min(1).max(120);
export const DEFAULT_DRIVE_FILING_TEMPLATE = "{year}-{month}-{type}-{reference}-{kind}-{index}";
export const DriveFilingFolderSchema = z.object({
  id: DriveFolderIdSchema,
  name: z.string(),
  sharedDrive: z.boolean(),
});
export const DriveFilingDestinationSchema = z.object({
  revision: z.string().uuid(),
  folder: DriveFilingFolderSchema,
  template: DriveFilingTemplateSchema,
  mode: DriveFilingModeSchema,
});
export const DriveFilingSettingsSchema = z.object({
  available: z.boolean(),
  pickerAvailable: z.boolean(),
  connection: z.enum(["disconnected", "connected", "reconnect"]),
  account: z.string().nullable(),
  destination: DriveFilingDestinationSchema.nullable(),
});
export const PreviewDriveFolderSchema = z
  .object({
    folderId: DriveFolderIdSchema,
    template: DriveFilingTemplateSchema,
  })
  .strict();
export const SaveDriveDestinationSchema = PreviewDriveFolderSchema.extend({
  mode: DriveFilingModeSchema,
  expectedRevision: z.string().uuid().nullable(),
  confirmAutomatic: z.boolean().default(false),
});
export const DriveFilingFileKindSchema = z.enum(["original", "bill-summary"]);
export const DriveFilingStateSchema = z.enum(["pending", "filed", "failed", "superseded"]);
export const DriveFilingErrorSchema = z.enum([
  "reconnect",
  "folder-unavailable",
  "file-moved",
  "file-unavailable",
  "source-unavailable",
  "provider-unavailable",
]);
export type DriveFilingError = z.infer<typeof DriveFilingErrorSchema>;
export const DriveFilingJobIdSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const DriveFilingRecordSchema = z.object({
  id: DriveFilingJobIdSchema,
  source: DriveFilingSourceSchema,
  revision: z.string(),
  kind: DriveFilingFileKindSchema,
  name: z.string(),
  status: DriveFilingStateSchema,
  error: DriveFilingErrorSchema.nullable(),
  fileUrl: z.string().url().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export const DriveFilingPreviewSchema = z.object({
  source: DriveFilingSourceSchema,
  revision: z.string(),
  destinationRevision: z.string().uuid(),
  folder: DriveFilingFolderSchema,
  files: z.array(z.object({ key: z.string(), kind: DriveFilingFileKindSchema, name: z.string() })),
});
export const FileInDriveSchema = z
  .object({
    revision: z.string().min(1).max(160),
    destinationRevision: z.string().uuid(),
    files: z.array(z.string().trim().min(1).max(160)).min(1).max(10),
  })
  .strict();
export const GoogleDriveConsentCompleteSchema = z
  .object({
    ticket: z.string().trim().min(1).max(8192),
    browserProof: z.string().trim().min(1).max(256),
  })
  .strict();

export type DriveFilingDestination = z.infer<typeof DriveFilingDestinationSchema>;
export type DriveFilingRecord = z.infer<typeof DriveFilingRecordSchema>;
export type DriveFilingSettings = z.infer<typeof DriveFilingSettingsSchema>;
export type DriveFilingPreview = z.infer<typeof DriveFilingPreviewSchema>;
export type DriveFilingFolder = z.infer<typeof DriveFilingFolderSchema>;
