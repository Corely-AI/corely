import { z } from "zod";

export const FinanceDocumentFileSchema = z.object({
  id: z.string().trim().min(1).max(200),
  title: z.string(),
  contentType: z.string().nullable(),
  sizeBytes: z.number().int().nonnegative().nullable(),
  kind: z.enum(["original", "generated", "evidence"]),
  recordedAt: z.string().datetime(),
  revision: z.number().int().positive(),
  current: z.boolean(),
});
export type FinanceDocumentFile = z.infer<typeof FinanceDocumentFileSchema>;
