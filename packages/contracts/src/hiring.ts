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

export const hiringStages = ["applied", "screening", "interview", "final"] as const;
const stage = z.enum(hiringStages);
const outcome = z.enum(["rejected", "withdrawn", "hired"]);
const at = z.string().datetime({ offset: true });
const actor = { actorId: id, actorName: z.string(), at };
const interview = {
  at,
  location: z.string().trim().min(1).max(500),
  interviewerIds: z
    .array(id)
    .min(1)
    .max(20)
    .refine((ids) => new Set(ids).size === ids.length),
};
export const HiringOpeningSchema = z
  .object({
    ...target,
    ...opening,
    status,
    stages: z
      .tuple([
        z.literal("applied"),
        z.literal("screening"),
        z.literal("interview"),
        z.literal("final"),
      ])
      .default([...hiringStages]),
  })
  .strict();
export const HiringCandidateSchema = z
  .object({
    ...target,
    ...candidate,
    retentionAt: z.string().datetime().nullable().default(null),
    staffId: id.nullable().default(null),
    stage: stage.default("applied"),
    history: z.array(z.object({ ...actor, stage })).default([]),
    interviews: z.array(z.object({ ...interview, id })).default([]),
    decision: z
      .object({ ...actor, outcome })
      .nullable()
      .default(null),
    documents: z.array(z.object({ id, filename })),
  })
  .strict();
export const HiringRegisterSchema = z.object({
  serverNow: z.string().datetime().optional(),
  canManage: z.boolean(),
  canHandoff: z.boolean().default(false),
  retentionDays: z.number().int().min(1).max(3650).default(30),
  members: z.array(z.object({ id, name: z.string() })),
  openings: z.array(HiringOpeningSchema),
  candidates: z.array(
    HiringCandidateSchema.extend({ email: z.union([candidate.email, z.literal("")]) })
  ),
});
export const HiringCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("setRetention"), days: z.number().int().min(1).max(3650) }).strict(),
  z.object({ type: z.literal("erase"), ...target, confirmed: z.literal(true) }).strict(),
  z
    .object({
      type: z.literal("handoff"),
      ...target,
      confirmed: z.literal(true),
      displayName: z.string().trim().min(1).max(160),
      jobTitle: z.string().trim().min(1).max(160),
    })
    .strict(),
  z.object({ type: z.literal("move"), ...target, stage }).strict(),
  z.object({ type: z.literal("schedule"), ...target, ...interview }).strict(),
  z.object({ type: z.literal("decide"), ...target, outcome }).strict(),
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
