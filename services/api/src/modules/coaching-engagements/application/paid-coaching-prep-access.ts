import { NotFoundException } from "@nestjs/common";
import type { PaidCoachingPreparation } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { coachingSessionHoldId } from "./coaching-session-times";
import type { CoachingEngagementRepositoryPort } from "./ports/coaching-engagement-repository.port";

type EngagementScope = { tenantId: string; workspaceId: string; engagementId: string };

type PrepCheckout = {
  bookingHoldId: string;
  clientEmail: string;
  coachUserId: string;
  prep?: PaidCoachingPreparation;
};

interface PrepCheckoutQuery {
  getByEngagement(scope: EngagementScope, tx?: TransactionContext): Promise<PrepCheckout | null>;
}

type PrepHold = { startAt: Date; endAt: Date; confirmedBookingId: string | null };
type PrepBooking = { id: string; startAt: Date; endAt: Date };

interface PrepBookingQuery {
  get(
    scope: { tenantId: string; workspaceId: string; holdId: string },
    tx?: TransactionContext
  ): Promise<PrepHold | null>;
  getConfirmedBooking(
    scope: { tenantId: string; workspaceId: string; holdId: string },
    tx?: TransactionContext
  ): Promise<PrepBooking | null>;
  lockConfirmedAppointment(
    scope: { tenantId: string; workspaceId: string; holdId: string },
    tx: TransactionContext
  ): Promise<{ hold: PrepHold; booking: PrepBooking } | null>;
}

interface PrepSessionRepository extends Pick<CoachingEngagementRepositoryPort, "findSessionById"> {
  lockInvoiceIssuance(scope: EngagementScope, tx: TransactionContext): Promise<void>;
}

interface PrepArtifactDownload {
  createSignedDownloadAttachment(input: {
    tenantId: string;
    documentId: string;
    filename: string;
  }): Promise<{ path: string }>;
}

export class PaidCoachingPrepAccess {
  constructor(
    private readonly checkouts: PrepCheckoutQuery,
    private readonly bookings: PrepBookingQuery,
    private readonly repo: PrepSessionRepository,
    private readonly artifacts: PrepArtifactDownload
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

  lock(scope: EngagementScope, tx: TransactionContext) {
    return this.repo.lockInvoiceIssuance(scope, tx);
  }

  async resolve(
    scope: EngagementScope,
    session: { bookingHoldId?: string | null },
    tx?: TransactionContext
  ) {
    const checkout = await this.checkouts.getByEngagement(scope, tx);
    if (!checkout) {
      return { kind: "legacy" } as const;
    }
    if (!checkout.prep) {
      return { kind: "unavailable" } as const;
    }
    const holdScope = {
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      holdId: coachingSessionHoldId(session, checkout),
    };
    const appointment = tx
      ? await this.bookings.lockConfirmedAppointment(holdScope, tx)
      : await this.readConfirmedAppointment(holdScope);
    if (!appointment) {
      return { kind: "unavailable" } as const;
    }
    return {
      kind: "confirmed",
      config: checkout.prep,
      appointment,
      clientEmail: checkout.clientEmail,
      coachUserId: checkout.coachUserId,
    } as const;
  }

  private async readConfirmedAppointment(scope: {
    tenantId: string;
    workspaceId: string;
    holdId: string;
  }) {
    const [booking, hold] = await Promise.all([
      this.bookings.getConfirmedBooking(scope),
      this.bookings.get(scope),
    ]);
    return booking && hold?.confirmedBookingId === booking.id ? { booking, hold } : null;
  }
}
