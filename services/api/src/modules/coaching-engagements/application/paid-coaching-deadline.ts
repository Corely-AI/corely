import { COACHING_EVENTS } from "@corely/contracts";
import { z } from "zod";
import type { OutboxPort, TransactionContext } from "@corely/kernel";
import type { CoachingBookingHolds } from "../../booking/public";
import type { CoachingBookingCheckout } from "../infrastructure/persist/coaching-booking-checkout.store";

export const PAID_BOOKING_RECHECK = "coaching.booking.recheck.v1";

export const paidBookingRecheckSchema = z.object({
  workspaceId: z.string().min(1),
  engagementId: z.string().min(1),
  deadline: z.enum(["checkout", "signature", "verification"]),
  dueAt: z.string().datetime(),
});

export function enqueuePaidBookingRecheck(
  outbox: OutboxPort,
  scope: { tenantId: string; workspaceId: string; engagementId: string },
  deadline: z.infer<typeof paidBookingRecheckSchema>["deadline"],
  dueAt: Date,
  tx: TransactionContext
): Promise<void> {
  const { tenantId, workspaceId, engagementId } = scope;
  return outbox.enqueue(
    {
      tenantId,
      eventType: PAID_BOOKING_RECHECK,
      availableAt: dueAt,
      dispatch: "outbox-only",
      payload: { workspaceId, engagementId, deadline, dueAt: dueAt.toISOString() },
    },
    tx
  );
}

export function enqueuePaidCoachingPrep(
  outbox: OutboxPort,
  params: { tenantId: string; workspaceId: string; engagementId: string; sessionId: string },
  dueAt: Date,
  tx?: TransactionContext
): Promise<void> {
  const { tenantId, ...payload } = params;
  return outbox.enqueue(
    {
      tenantId,
      eventType: COACHING_EVENTS.PREP_FORM_REQUESTED,
      availableAt: dueAt,
      dispatch: "outbox-only",
      payload,
    },
    tx
  );
}

export async function scheduleCapturedBookingDeadlines(
  outbox: OutboxPort,
  holds: Pick<CoachingBookingHolds, "get" | "extend">,
  scope: { tenantId: string; workspaceId: string; engagementId: string },
  checkout: Pick<CoachingBookingCheckout, "bookingHoldId" | "signatureDeadline">,
  tx: TransactionContext
): Promise<void> {
  const { tenantId, workspaceId } = scope;
  const holdScope = { tenantId, workspaceId, holdId: checkout.bookingHoldId };
  const hold = await holds.get(holdScope, tx);
  const signatureDeadline = new Date(checkout.signatureDeadline);
  if (hold) {
    const graceUntil = new Date(
      Math.min(signatureDeadline.getTime() + 15 * 60_000, hold.startAt.getTime() - 1)
    );
    await holds.extend(holdScope, graceUntil, tx);
    if (graceUntil > signatureDeadline) {
      await enqueuePaidBookingRecheck(outbox, scope, "verification", graceUntil, tx);
    }
  }
  await enqueuePaidBookingRecheck(outbox, scope, "signature", signatureDeadline, tx);
}

export const PROGRAMME_SCHEDULE_REQUESTED = "coaching.programme.schedule-requested.v1";

/** Later sessions are booked in the background so confirmation never waits for them. */
export async function requestProgrammeSchedule(
  outbox: Pick<OutboxPort, "enqueue">,
  {
    tenantId,
    workspaceId,
    engagementId,
  }: { tenantId: string; workspaceId: string; engagementId: string },
  checkout: Pick<CoachingBookingCheckout, "programme">,
  tx: TransactionContext
) {
  if (checkout.programme) {
    await outbox.enqueue(
      {
        tenantId,
        eventType: PROGRAMME_SCHEDULE_REQUESTED,
        dispatch: "outbox-only",
        payload: { workspaceId, engagementId },
      },
      tx
    );
  }
}
