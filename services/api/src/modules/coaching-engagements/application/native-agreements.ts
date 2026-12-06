import {
  ForbiddenException,
  BadRequestException,
  Inject,
  Injectable,
  ConflictException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import {
  CLOCK_PORT_TOKEN,
  UNIT_OF_WORK,
  type ClockPort,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import { CreateSignRequestDraftSchema, type SignRequestDraft } from "@corely/contracts";
import { CoachingBookingHolds } from "../../booking/public";
import { CreateSignRequestDraftUseCase, SendSignRequestUseCase } from "../../sign/public";
import { CUSTOMER_QUERY_PORT, type CustomerQueryPort } from "../../party/public";
import { canManageEngagement } from "../domain/coaching-state.machine";
import type { CoachingEngagementRecord } from "../domain/coaching.types";
import type { CoachingEngagementRepositoryPort } from "./ports/coaching-engagement-repository.port";

interface AgreementRepository extends Pick<
  CoachingEngagementRepositoryPort,
  "findEngagementById" | "createTimelineEntry"
> {
  lockInvoiceIssuance(
    scope: { tenantId: string; workspaceId: string; engagementId: string },
    tx: TransactionContext
  ): Promise<void>;
  nativeAgreementEvent(
    tenantId: string,
    workspaceId: string,
    stage: "prepared" | "verified",
    requestId: string,
    tx: TransactionContext
  ): Promise<{ engagementId: string } | null>;
  recordVerifiedAgreement(
    tenantId: string,
    workspaceId: string,
    engagementId: string,
    requestId: string,
    artifactSha256: string,
    tx: TransactionContext
  ): Promise<void>;
}

export interface PaidCoachingAgreement {
  tenantId: string;
  workspaceId: string;
  engagementId: string;
  bookingHoldId: string;
  clientPartyId: string;
  clientName: string;
  clientEmail: string;
  approvedByUserId: string;
  signTemplateId: string;
  signTemplateRevision: number;
  signRoleId: string;
  signConsent: string;
  signatureDeadline: string;
}

function paidAgreementKey(agreement: PaidCoachingAgreement): string {
  const hash = createHash("sha256")
    .update(JSON.stringify([agreement.tenantId, agreement.workspaceId, agreement.bookingHoldId]))
    .digest("hex");
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    "4" + hash.slice(13, 16),
    "8" + hash.slice(17, 20),
    hash.slice(20, 32),
  ].join("-");
}

@Injectable()
export class NativeCoachingAgreements {
  constructor(
    @Inject("coaching-engagements/repo") private readonly repo: AgreementRepository,
    private readonly createSignRequestDraft: CreateSignRequestDraftUseCase,
    private readonly sendSignRequest: SendSignRequestUseCase,
    @Inject(CUSTOMER_QUERY_PORT) private readonly customers: CustomerQueryPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(CoachingBookingHolds) private readonly holds: Pick<CoachingBookingHolds, "get">,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async sendPaid(agreement: PaidCoachingAgreement): Promise<void> {
    const { tenantId, workspaceId, engagementId, approvedByUserId: userId } = agreement;
    const ctx: UseCaseContext = { tenantId, workspaceId, userId };
    await this.uow.withinTransaction(async (tx) => {
      await this.repo.lockInvoiceIssuance({ tenantId, workspaceId, engagementId }, tx);
      const engagement = await this.repo.findEngagementById(
        tenantId,
        workspaceId,
        engagementId,
        tx
      );
      if (
        !engagement ||
        engagement.clientPartyId !== agreement.clientPartyId ||
        engagement.paymentStatus !== "captured" ||
        engagement.contractStatus !== "pending"
      ) {
        return;
      }
      const hold = await this.holds.get(
        { tenantId, workspaceId, holdId: agreement.bookingHoldId },
        tx
      );
      const now = this.clock.now();
      if (
        hold?.status !== "ACTIVE" ||
        hold.bookedByPartyId !== agreement.clientPartyId ||
        hold.expiresAt <= now ||
        new Date(agreement.signatureDeadline) <= now
      ) {
        return;
      }

      const draft = await this.createSignRequestDraft.execute(
        ctx,
        {
          templateId: agreement.signTemplateId,
          templateRevision: agreement.signTemplateRevision,
          routing: "parallel",
          recipients: [
            {
              roleId: agreement.signRoleId,
              name: agreement.clientName,
              email: agreement.clientEmail,
            },
          ],
        },
        paidAgreementKey(agreement),
        tx
      );

      await this.bindDraft(engagement, userId, draft, tx, agreement.bookingHoldId);
      await this.sendSignRequest.execute(
        ctx,
        draft.requestId,
        {
          confirm: true,
          expiresAt: agreement.signatureDeadline,
          consent: agreement.signConsent,
          invitation: "Review and sign the agreement to confirm your paid coaching appointment.",
          canonicalSha256: draft.canonicalSha256,
        },
        tx
      );
    });
  }
  prepare(ctx: UseCaseContext, engagementId: string, body: unknown, key: string) {
    const input = CreateSignRequestDraftSchema.parse(body);
    return this.uow.withinTransaction(async (tx) => {
      const { tenantId, workspaceId, userId } = ctx;
      if (!tenantId || !workspaceId || !userId) {
        throw new ForbiddenException();
      }
      const engagement = await this.repo.findEngagementById(
        tenantId,
        workspaceId,
        engagementId,
        tx
      );
      if (!engagement || !canManageEngagement(engagement, ctx)) {
        throw new ForbiddenException();
      }
      const client = await this.customers.getCustomerBillingSnapshot(
        tenantId,
        engagement.clientPartyId
      );
      if (
        !client?.email ||
        input.recipients.length !== 1 ||
        input.recipients[0].email.toLowerCase() !== client.email.toLowerCase()
      ) {
        throw new BadRequestException(
          "Assign the coaching client's email to the single recipient role"
        );
      }
      const draft = await this.createSignRequestDraft.execute(ctx, input, key, tx);
      await this.bindDraft(engagement, userId, draft, tx);
      return draft;
    });
  }

  private async bindDraft(
    engagement: Pick<CoachingEngagementRecord, "id" | "status" | "tenantId" | "workspaceId">,
    userId: string,
    draft: SignRequestDraft,
    tx: TransactionContext,
    bookingHoldId?: string
  ): Promise<void> {
    const { tenantId, workspaceId, id: engagementId, status } = engagement;
    const prior = await this.repo.nativeAgreementEvent(
      tenantId,
      workspaceId,
      "prepared",
      draft.requestId,
      tx
    );
    if (prior) {
      if (prior.engagementId !== engagementId) {
        throw new ConflictException("Request already bound to another agreement");
      }
      return;
    }

    const now = new Date();
    await this.repo.createTimelineEntry(
      {
        id: "sign-prepared-" + draft.requestId,
        tenantId,
        workspaceId,
        engagementId,
        eventType: "coaching.agreement.prepared",
        stateFrom: status,
        stateTo: status,
        actorUserId: userId,
        metadata: {
          requestId: draft.requestId,
          templateRevision: draft.templateRevision,
          title: draft.title,
          ...(bookingHoldId ? { bookingHoldId } : {}),
        },
        occurredAt: now,
        createdAt: now,
      },
      tx
    );
  }
  verified(tenantId: string, workspaceId: string, requestId: string, sha256: string) {
    return this.uow.withinTransaction(async (tx) => {
      const link = await this.repo.nativeAgreementEvent(
        tenantId,
        workspaceId,
        "prepared",
        requestId,
        tx
      );
      if (!link) {
        return;
      }
      await this.repo.recordVerifiedAgreement(
        tenantId,
        workspaceId,
        link.engagementId,
        requestId,
        sha256,
        tx
      );
    });
  }
}
