import { z } from "zod";

export const RECURRING_ORDER_INVITATION_DELIVERED =
  "purchasing.recurring-order.invitation-delivered.v1";
export const RecurringOrderInvitationSchema = z.object({
  workspaceId: z.string().min(1),
  orderId: z.string().min(1),
  deliveryId: z.string().uuid(),
  expiresAt: z.string().datetime(),
});
