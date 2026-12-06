import { CoachingArtifactService } from "../infrastructure/documents/coaching-artifact.service";
import { Injectable, NotFoundException } from "@nestjs/common";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { CoachingBookingHolds } from "../../booking/public";
import { PrismaCoachingEngagementRepositoryAdapter } from "../infrastructure/persist/prisma-coaching-engagement-repository.adapter";
import { CoachingBookingCheckoutStore } from "../infrastructure/persist/coaching-booking-checkout.store";

@Injectable()
export class PaidCoachingPrepAccess {
  constructor(
    private readonly checkouts: CoachingBookingCheckoutStore,
    private readonly bookings: CoachingBookingHolds,
    private readonly repo: PrismaCoachingEngagementRepositoryAdapter,
    private readonly artifacts: CoachingArtifactService
  ) {}

  async download(clientPartyId: string, sessionId: string, context: UseCaseContext) {
    const { tenantId, workspaceId, userId } = context;
    if (!tenantId || !workspaceId || !userId) {
      throw new NotFoundException("Preparation response not found.");
    }
    const session = await this.repo.findSessionById(tenantId, workspaceId, sessionId);
    if (
      !session?.prepDocumentId ||
      session.engagement.archivedAt ||
      session.engagement.clientPartyId !== clientPartyId ||
      session.engagement.coachUserId !== userId
    ) {
      throw new NotFoundException("Preparation response not found.");
    }
    const attachment = await this.artifacts.createSignedDownloadAttachment({
      tenantId,
      documentId: session.prepDocumentId,
      filename: "coaching-preparation.pdf",
    });
    return { url: attachment.path };
  }

  lock(
    scope: { tenantId: string; workspaceId: string; engagementId: string },
    tx: TransactionContext
  ) {
    return this.repo.lockInvoiceIssuance(scope, tx);
  }

  async resolve(
    scope: { tenantId: string; workspaceId: string; engagementId: string },
    tx?: TransactionContext
  ) {
    const checkout = await this.checkouts.getByEngagement(scope, tx);
    if (!checkout) {
      return { kind: "legacy" } as const;
    }
    const booking = await this.bookings.getConfirmedBooking(
      {
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        holdId: checkout.bookingHoldId,
      },
      tx
    );
    if (!checkout.prep || !booking) {
      return { kind: "unavailable" } as const;
    }
    return {
      kind: "confirmed",
      config: checkout.prep,
      clientEmail: checkout.clientEmail,
      coachUserId: checkout.coachUserId,
    } as const;
  }
}
