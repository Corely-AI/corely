import { z } from "zod";
export const CrmNoteAttachmentSchema = z.object({
  id: z.string().startsWith("crm-note-private-"),
  fileName: z.string().min(1).max(255),
  contentType: z.enum(["application/pdf", "image/png", "image/jpeg", "text/plain"]),
  sizeBytes: z
    .number()
    .int()
    .positive()
    .max(5 * 1024 * 1024),
  metadata: z.object({ workspaceId: z.string().min(1), createdAt: z.string().datetime() }),
});
export const RemoveCrmNoteAttachmentSchema = z
  .object({ idempotencyKey: z.string().min(1).max(128) })
  .strict();
export const PinCrmNoteSchema = z
  .object({
    pinned: z.boolean(),
    idempotencyKey: z.string().min(1).max(128),
  })
  .strict();
export const UploadCrmNoteAttachmentSchema = z
  .object({
    fileName: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .refine(
        (value) =>
          !value.includes("/") &&
          !value.includes("\\") &&
          [...value].every(
            (character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127
          ),
        "Use a plain file name"
      ),
    contentType: CrmNoteAttachmentSchema.shape.contentType,
    base64: z
      .string()
      .min(4)
      .max(7_000_000)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
    idempotencyKey: z.string().min(1).max(128),
  })
  .strict();
export type CrmNoteAttachment = z.infer<typeof CrmNoteAttachmentSchema>;
export type PinCrmNote = z.infer<typeof PinCrmNoteSchema>;
export type UploadCrmNoteAttachment = z.infer<typeof UploadCrmNoteAttachmentSchema>;
