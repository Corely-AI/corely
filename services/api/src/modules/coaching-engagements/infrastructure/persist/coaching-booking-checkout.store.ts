import { Inject, Injectable } from "@nestjs/common";
import { EXT_KV_PORT, PrismaService, getPrismaClient, type ExtKvPort } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { z } from "zod";
import {
  PaidCoachingDebriefSchema,
  PaidCoachingPreparationSchema,
  PaidCoachingProgrammeSchema,
} from "@corely/contracts";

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
  /** Everything needed to book later sessions, unaffected by later service changes. */
  programme: PaidCoachingProgrammeSchema.extend({
    timezone: z.string().min(1),
    firstStartAt: z.string().datetime(),
    durationMinutes: z.number().int().positive(),
    bufferBeforeMinutes: z.number().int().nonnegative(),
    bufferAfterMinutes: z.number().int().nonnegative(),
    resourceId: z.string().min(1),
  }).optional(),
});

export type CoachingBookingCheckout = Required<
  Omit<z.infer<typeof checkoutSchema>, "prep" | "debrief" | "programme">
> &
  Pick<z.infer<typeof checkoutSchema>, "prep" | "debrief"> & {
    programme?: Required<NonNullable<z.infer<typeof checkoutSchema>["programme"]>>;
  };

interface CheckoutScope {
  tenantId: string;
  workspaceId: string;
  engagementId: string;
}
type CheckoutHoldScope = Omit<CheckoutScope, "engagementId"> & {
  holdId: string;
  clientPartyId: string;
};

@Injectable()
export class CoachingBookingCheckoutStore {
  constructor(
    @Inject(EXT_KV_PORT) private readonly storage: ExtKvPort,
    private readonly prisma: PrismaService
  ) {}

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

  async getByHold(scope: CheckoutHoldScope, tx?: TransactionContext) {
    const { tenantId, moduleId, scope: namespace } = this.key({ ...scope, engagementId: "" });
    const [row, duplicate] = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: {
        tenantId,
        moduleId,
        scope: namespace,
        value: { path: ["bookingHoldId"], equals: scope.holdId },
      },
      select: { key: true, value: true },
      take: 2,
    });
    if (!row || duplicate) {
      return null;
    }
    const checkout = checkoutSchema.parse(row.value) as CoachingBookingCheckout;
    return checkout.clientPartyId === scope.clientPartyId
      ? { engagementId: row.key, checkout }
      : null;
  }

  async hostForHold(scope: CheckoutHoldScope, tx?: TransactionContext) {
    return (await this.getByHold(scope, tx))?.checkout.coachUserId ?? null;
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
