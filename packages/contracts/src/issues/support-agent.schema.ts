import { z } from "zod";

const ticketId = z.string().regex(/^[0-9a-f]{64}$/);
const ticketVersion = z.number().int().nonnegative();
export const SupportAgentListInputSchema = z
  .object({ cursor: ticketId.optional(), limit: z.number().int().min(1).max(25).default(20) })
  .strict();
export const SupportAgentReadInputSchema = z.object({ ticketId }).strict();
export const SupportAgentWorkReasonSchema = z.enum(["NEW", "REOPENED", "RETURNED"]);
export type SupportAgentWorkReason = z.infer<typeof SupportAgentWorkReasonSchema>;
export const SupportAgentListSchema = z
  .object({
    items: z.array(
      z.object({ ticketId, ticketVersion, reason: SupportAgentWorkReasonSchema }).strict()
    ),
    nextCursor: ticketId.nullable(),
  })
  .strict();
export const SupportAgentConversationSchema = z
  .object({
    ticketId,
    ticketVersion,
    locale: z.string(),
    reviewerInstructions: z.string().nullable(),
    truncated: z.boolean(),
    messages: z.array(
      z
        .object({
          direction: z.enum(["INBOUND", "OUTBOUND"]),
          sentAt: z.string().datetime(),
          subject: z.string(),
          body: z.string(),
        })
        .strict()
    ),
  })
  .strict();
