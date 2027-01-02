import { z } from "zod";

export const PortalSessionBindingSchema = z.object({
  sessionId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  userId: z.string().min(1),
});

export type PortalSessionBinding = z.infer<typeof PortalSessionBindingSchema>;

export const PortalSessionRefreshSchema = z.object({
  sessionId: PortalSessionBindingSchema.shape.sessionId,
  accessToken: z.string().min(1),
});

export const PortalVerifiedSessionSchema = PortalSessionRefreshSchema.extend({
  user: z.object({
    userId: PortalSessionBindingSchema.shape.userId,
    email: z.string(),
    displayName: z.string(),
    role: z.enum(["GUARDIAN", "STUDENT"]),
  }),
});

export type PortalVerifiedSession = z.infer<typeof PortalVerifiedSessionSchema>;
