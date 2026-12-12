import { z } from "zod";

const verificationToken = z.string().regex(/^[0-9a-f]{64}$/);

export const RequestCoachingBookingVerificationSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(254),
});

export const StartPaidCoachingBookingSchema = z.object({
  startAt: z.string().datetime(),
  verificationToken,
  idempotencyKey: z.string().uuid(),
});

export const GetPaidCoachingReceiptSchema = z.object({
  engagementId: z.string().min(1).max(128),
  verificationToken,
});

export const RequestPaidCoachingReceiptVerificationSchema = GetPaidCoachingReceiptSchema.pick({
  engagementId: true,
}).merge(RequestCoachingBookingVerificationSchema.pick({ email: true }));
