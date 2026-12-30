import { z } from "zod";

export const CustomerChannelSchema = z.enum(["WEB_CHAT", "MOBILE"]);
export type CustomerChannel = z.infer<typeof CustomerChannelSchema>;
export const CustomerThreadIdSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const CustomerChannelMessageInputSchema = z
  .object({
    idempotencyKey: z.string().uuid(),
    body: z
      .string()
      .trim()
      .min(1)
      .max(4000)
      .refine((value) => !value.includes("\0")),
    screenshot: z
      .object({
        contentType: z.enum(["image/png", "image/jpeg"]),
        base64: z
          .string()
          .min(1)
          .max(262_144)
          .regex(/^[A-Za-z0-9+/]+={0,2}$/),
      })
      .strict()
      .optional(),
  })
  .strict();
export const CustomerChannelPageQuerySchema = z
  .object({
    after: z.coerce.number().int().min(0).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
export const CustomerThreadSummarySchema = z.object({
  id: CustomerThreadIdSchema,
  version: z.number().int().nonnegative(),
  status: z.enum(["OPEN", "RESOLVED"]),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export const CustomerChannelMessageSchema = z.object({
  id: CustomerThreadIdSchema,
  direction: z.enum(["INBOUND", "OUTBOUND"]),
  body: z.string(),
  createdAt: z.string().datetime(),
  state: z.enum(["VISIBLE", "PENDING_REVIEW", "DISMISSED"]),
  screenshotId: CustomerThreadIdSchema.nullable(),
});
export const CustomerThreadPageSchema = z.object({
  thread: CustomerThreadSummarySchema,
  messages: z.array(CustomerChannelMessageSchema),
  nextAfter: z.number().nullable(),
});
export const CustomerThreadListSchema = z.object({
  threads: z.array(CustomerThreadSummarySchema),
  nextAfter: z.number().nullable(),
});
export const CustomerChannelReviewReplySchema = z
  .object({
    idempotencyKey: z.string().uuid(),
    version: z.number().int().nonnegative(),
    body: z
      .string()
      .max(4000)
      .refine((value) => Boolean(value.trim()) && !value.includes("\0")),
  })
  .strict();
export type CustomerChannelMessageInput = z.infer<typeof CustomerChannelMessageInputSchema>;
export type CustomerChannelPageQuery = z.input<typeof CustomerChannelPageQuerySchema>;

const websitePage = {
  siteId: z.string().min(1).max(160),
  path: z.string().startsWith("/").max(1000),
  locale: z
    .string()
    .regex(/^[a-z]{2}(?:-[a-zA-Z]{2})?$/)
    .optional(),
};
export const WebsiteSupportChatRequestSchema = z.discriminatedUnion("action", [
  z.object({ ...websitePage, action: z.literal("status") }).strict(),
  z.object({ ...websitePage, action: z.literal("open") }).strict(),
  z
    .object({
      ...websitePage,
      action: z.literal("start"),
      message: CustomerChannelMessageInputSchema,
    })
    .strict(),
  z
    .object({ ...websitePage, action: z.literal("list"), page: CustomerChannelPageQuerySchema })
    .strict(),
  z
    .object({
      ...websitePage,
      action: z.literal("read"),
      threadId: CustomerThreadIdSchema,
      page: CustomerChannelPageQuerySchema,
    })
    .strict(),
  z
    .object({
      ...websitePage,
      action: z.literal("follow-up"),
      threadId: CustomerThreadIdSchema,
      message: CustomerChannelMessageInputSchema,
    })
    .strict(),
  z
    .object({
      ...websitePage,
      action: z.literal("screenshot"),
      threadId: CustomerThreadIdSchema,
      attachmentId: CustomerThreadIdSchema,
    })
    .strict(),
]);
export const WebsiteSupportChatStatusSchema = z.object({
  accepting: z.boolean(),
  returning: z.boolean(),
});
