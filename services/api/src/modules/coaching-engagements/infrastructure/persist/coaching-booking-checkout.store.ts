import { Inject, Injectable } from "@nestjs/common";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { z } from "zod";
import { PaidCoachingDebriefSchema, PaidCoachingPreparationSchema } from "@corely/contracts";

export const coachingBookingCheckoutNamespace = {
  moduleId: "coaching-engagements",
  scopePrefix: "workspace:",
  scopeSuffix: ":booking-checkout",
};

const checkoutSchema = z.object({
  bookingHoldId: z.string().min(1),
  serviceOfferingId: z.string().min(1),
  clientPartyId: z.string().min(1),
  clientName: z.string().min(1),
  clientEmail: z.string().email(),
  coachUserId: z.string().min(1),
  authorizedByUserId: z.string().min(1),
  signTemplateId: z.string().uuid(),
  signTemplateRevision: z.number().int().positive(),
  signRoleId: z.string().min(1),
  signConsent: z.string().min(1),
  checkoutExpiresAt: z.string().datetime(),
  signatureDeadline: z.string().datetime(),
  prep: PaidCoachingPreparationSchema.optional(),
  debrief: PaidCoachingDebriefSchema.optional(),
});

export type CoachingBookingCheckout = Required<
  Omit<z.infer<typeof checkoutSchema>, "prep" | "debrief">
> &
  Pick<z.infer<typeof checkoutSchema>, "prep" | "debrief">;

interface CheckoutScope {
  tenantId: string;
  workspaceId: string;
  engagementId: string;
}

@Injectable()
export class CoachingBookingCheckoutStore {
  constructor(@Inject(EXT_KV_PORT) private readonly storage: ExtKvPort) {}

  async getByEngagement(
    scope: CheckoutScope,
    transaction?: TransactionContext
  ): Promise<CoachingBookingCheckout | null> {
    const entry = await this.storage.get(this.key(scope), transaction);
    return entry ? (checkoutSchema.parse(entry.value) as CoachingBookingCheckout) : null;
  }

  async getByEngagements(scope: Omit<CheckoutScope, "engagementId">, engagementIds: string[]) {
    if (!engagementIds.length) {
      return new Map<string, CoachingBookingCheckout>();
    }
    const { tenantId, moduleId, scope: namespace } = this.key({ ...scope, engagementId: "" });
    const entries = await this.storage.list({
      tenantId,
      moduleId,
      scope: namespace,
      keys: engagementIds,
    });
    return new Map(
      entries.map(({ key, value }) => [key, checkoutSchema.parse(value) as CoachingBookingCheckout])
    );
  }

  async save(
    scope: CheckoutScope,
    checkout: CoachingBookingCheckout,
    transaction: TransactionContext
  ) {
    await this.storage.set(
      { ...this.key(scope), value: checkoutSchema.parse(checkout) },
      transaction
    );
  }

  async bindPreparationBooking(
    scope: CheckoutScope,
    bookingId: string,
    sessionId: string,
    tx: TransactionContext
  ) {
    await this.storage.set(
      {
        ...this.prepBookingKey(scope, bookingId),
        value: { engagementId: scope.engagementId, sessionId },
      },
      tx
    );
  }

  async preparationForBooking(scope: Omit<CheckoutScope, "engagementId">, bookingId: string) {
    const entry = await this.storage.get(this.prepBookingKey(scope, bookingId));
    return entry
      ? z
          .object({ engagementId: z.string().min(1), sessionId: z.string().min(1) })
          .parse(entry.value)
      : null;
  }

  private prepBookingKey(
    { tenantId, workspaceId }: Omit<CheckoutScope, "engagementId">,
    bookingId: string
  ) {
    return {
      tenantId,
      moduleId: coachingBookingCheckoutNamespace.moduleId,
      scope: `workspace:${workspaceId}:booking-preparation`,
      key: bookingId,
    };
  }

  private key({ tenantId, workspaceId, engagementId }: CheckoutScope) {
    return {
      tenantId,
      moduleId: coachingBookingCheckoutNamespace.moduleId,
      scope:
        coachingBookingCheckoutNamespace.scopePrefix +
        workspaceId +
        coachingBookingCheckoutNamespace.scopeSuffix,
      key: engagementId,
    };
  }
}
