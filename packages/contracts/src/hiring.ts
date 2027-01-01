import { z } from "zod";

const id = z.string().min(1).max(128);
const target = { id, version: z.number().int().positive() };
const opening = { title: z.string().trim().min(1).max(160), ownerId: id, managerId: id };
const status = z.enum(["open", "closed", "archived"]);
const candidate = {
  openingId: id,
  name: z.string().trim().min(1).max(160),
  email: z.string().trim().email().max(254).toLowerCase(),
  phone: z
    .string()
    .trim()
    .max(48)
    .refine((v) => !v || (/^[+()0-9 .-]+$/.test(v) && v.replace(/\D/g, "").length >= 6)),
  source: z.string().trim().max(160),
  notes: z.string().trim().max(4000),
};
const filename = z
  .string()
  .trim()
  .min(5)
  .max(180)
  .regex(/^[^/\\\p{Cc}]+\.pdf$/iu);

export const HiringOpeningSchema = z.object({ ...target, ...opening, status }).strict();
export const HiringCandidateSchema = z
  .object({ ...target, ...candidate, documents: z.array(z.object({ id, filename })) })
  .strict();
export const HiringRegisterSchema = z.object({
  canManage: z.boolean(),
  members: z.array(z.object({ id, name: z.string() })),
  openings: z.array(HiringOpeningSchema),
  candidates: z.array(HiringCandidateSchema),
});
export const HiringCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("createOpening"), ...opening }).strict(),
  z.object({ type: z.literal("editOpening"), ...target, ...opening, status }).strict(),
  z.object({ type: z.literal("addCandidate"), ...candidate }).strict(),
  z
    .object({
      type: z.literal("uploadDocument"),
      ...target,
      filename,
      base64: z.string().min(8).max(2796204),
    })
    .strict(),
]);
export type HiringOpening = z.infer<typeof HiringOpeningSchema>;
export type HiringCandidate = z.infer<typeof HiringCandidateSchema>;
export type HiringRegister = z.infer<typeof HiringRegisterSchema>;
export type HiringCommand = z.infer<typeof HiringCommandSchema>;
