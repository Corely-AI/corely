import { Injectable } from "@nestjs/common";
import { TemplateDocuments, templateDocumentId } from "../../documents/public";
import { signedArtifactOwner } from "../../sign/public";
import { CoachingBookingCheckoutStore } from "../infrastructure/persist/coaching-booking-checkout.store";
import { PrismaCoachingEngagementRepositoryAdapter } from "../infrastructure/persist/prisma-coaching-engagement-repository.adapter";

type Scope = { tenantId: string; workspaceId: string; engagementId: string };

@Injectable()
export class CoachingSignedAgreement {
  constructor(
    private readonly repo: PrismaCoachingEngagementRepositoryAdapter,
    private readonly checkouts: CoachingBookingCheckoutStore,
    private readonly documents: TemplateDocuments
  ) {}

  /** Call after authorizing access to the scoped engagement. */
  async read(scope: Scope): Promise<Buffer | null> {
    const { tenantId, workspaceId, engagementId } = scope;
    const engagement = await this.repo.findEngagementById(tenantId, workspaceId, engagementId);
    if (engagement?.contractStatus !== "signed" || !engagement.signedContractDocumentId) {
      return null;
    }
    const checkout = await this.checkouts.getByEngagement(scope);
    if (!checkout || checkout.clientPartyId !== engagement.clientPartyId) {
      return null;
    }
    const requestId = await this.repo.findPaidBookingAgreement({
      ...scope,
      bookingHoldId: checkout.bookingHoldId,
    });
    if (!requestId) {
      return null;
    }
    const sha256 = await this.repo.findVerifiedAgreement(scope, requestId);
    if (!sha256) {
      return null;
    }
    const owner = signedArtifactOwner({ tenantId, workspaceId, requestId }, sha256);
    return templateDocumentId(owner) === engagement.signedContractDocumentId
      ? this.documents.read(owner)
      : null;
  }
}
