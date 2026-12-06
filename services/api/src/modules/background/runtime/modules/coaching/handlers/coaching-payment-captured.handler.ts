import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import {
  CoachingBookingCheckoutStore,
  NativeCoachingAgreements,
  PaidCoachingBookingResolution,
} from "../../../../../coaching-engagements/public";
import { CoachingBookingHolds } from "../../../../../booking/public";
import {
  CUSTOMER_QUERY_PORT,
  type CustomerQueryPort,
} from "../../../../../party/application/ports/customer-query.port";
import {
  EMAIL_SENDER_PORT,
  OUTBOX_PORT,
  ID_GENERATOR_TOKEN,
  CLOCK_PORT_TOKEN,
  UNIT_OF_WORK,
  isErr,
  type ClockPort,
  type EmailSenderPort,
  type IdGeneratorPort,
  type OutboxPort,
  type TransactionContext,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { EnvService } from "@corely/config";
import { EventHandler, OutboxEvent } from "../../outbox/event-handler.interface";
import { PrismaCoachingEngagementRepositoryAdapter } from "../../../../../coaching-engagements/infrastructure/persist/prisma-coaching-engagement-repository.adapter";
import type {
  CoachingEngagementRecord,
  CoachingOfferRecord,
  CoachingPaymentRecord,
} from "../../../../../coaching-engagements/domain/coaching.types";
import { InvoicesApplication } from "../../../../../invoices/application/invoices.application";
import { PrismaInvoiceRepoAdapter } from "../../../../../invoices/infrastructure/adapters/prisma-invoice-repository.adapter";
import { toInvoiceDto } from "../../../../../invoices/application/use-cases/shared/invoice-dto.mapper";
import { DocumentsApplication } from "../../../../../documents/application/documents.application";
import {
  COACHING_EVENTS,
  type CoachingPaymentCapturedEvent,
  type InvoiceDto,
} from "@corely/contracts";
import {
  buildEmailMessage,
  buildLocalizedOfferTitle,
  maybeIssueMeetingLink,
} from "../coaching-workflow.helpers";

@Injectable()
export class CoachingPaymentCapturedHandler implements EventHandler {
  readonly eventType = COACHING_EVENTS.PAYMENT_CAPTURED;

  constructor(
    private readonly repo: PrismaCoachingEngagementRepositoryAdapter,
    private readonly invoices: InvoicesApplication,
    private readonly invoiceRepo: PrismaInvoiceRepoAdapter,
    private readonly documents: DocumentsApplication,
    @Inject(CUSTOMER_QUERY_PORT) private readonly customerQuery: CustomerQueryPort,
    @Inject(EMAIL_SENDER_PORT) private readonly emailSender: EmailSenderPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(ID_GENERATOR_TOKEN) private readonly idGenerator: IdGeneratorPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    private readonly env: EnvService,
    private readonly checkoutStore: CoachingBookingCheckoutStore,
    private readonly bookingHolds: CoachingBookingHolds,
    private readonly agreements: NativeCoachingAgreements,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    private readonly resolution: PaidCoachingBookingResolution
  ) {}

  async handle(event: OutboxEvent): Promise<void> {
    const payload = event.payload as CoachingPaymentCapturedEvent;
    const engagement = await this.repo.findEngagementById(
      event.tenantId,
      payload.workspaceId,
      payload.engagementId
    );
    if (!engagement) {
      return;
    }

    const scope = {
      tenantId: event.tenantId,
      workspaceId: payload.workspaceId,
      engagementId: payload.engagementId,
    };
    const checkout = await this.checkoutStore.getByEngagement(scope);
    if (checkout) {
      const payment = await this.repo.findLatestPaymentByEngagement(event.tenantId, engagement.id);
      if (
        !payment ||
        payment.workspaceId !== scope.workspaceId ||
        (payment.status !== "captured" &&
          !(payment.status === "refunded" && engagement.contractStatus === "failed")) ||
        !payment.providerCheckoutSessionId ||
        payment.providerCheckoutSessionId !== payload.checkoutSessionId ||
        checkout.clientPartyId !== engagement.clientPartyId
      ) {
        return;
      }

      const hold = await this.bookingHolds.get({ ...scope, holdId: checkout.bookingHoldId });
      if (hold && hold.bookedByPartyId !== checkout.clientPartyId) {
        return;
      }

      const issue = this.ensureInvoiceIssued({
        event,
        payload,
        engagement,
        payment,
        customerEmail: checkout.clientEmail,
        isBookingCheckout: true,
      });
      const now = this.clock.now();
      const awaitingSignature =
        hold?.status === "ACTIVE" &&
        hold.expiresAt > now &&
        new Date(checkout.signatureDeadline) > now;
      const bookingWorkflow = awaitingSignature
        ? this.agreements
            .sendPaid({
              ...scope,
              ...checkout,
              approvedByUserId: checkout.authorizedByUserId,
            })
            .catch(async (error: unknown) => {
              if (!(error instanceof ForbiddenException)) {
                throw error;
              }
              await this.resolution.releaseUnsendableAgreement(scope);
            })
        : this.resolution.resolve(scope);
      for (const result of await Promise.allSettled([issue, bookingWorkflow])) {
        if (result.status === "rejected") {
          throw result.reason;
        }
      }
      return;
    }

    const customer = await this.customerQuery.getCustomerBillingSnapshot(
      event.tenantId,
      engagement.clientPartyId
    );
    const payment = await this.repo.findLatestPaymentByEngagement(event.tenantId, engagement.id);
    if (!payment || payment.status !== "captured") {
      return;
    }

    const invoiceId = await this.ensureInvoiceIssued({
      event,
      payload,
      engagement,
      payment,
      customerEmail: customer?.email ?? null,
    });

    if (engagement.contractStatus !== "signed") {
      return;
    }

    const sessions = await this.repo.listSessions(
      event.tenantId,
      payload.workspaceId,
      { engagementId: engagement.id },
      { page: 1, pageSize: 1 }
    );
    const session = sessions.items[0];
    if (!session) {
      return;
    }

    if (engagement.offer.prepFormTemplate && !session.prepRequestedAt) {
      await this.outbox.enqueue({
        tenantId: event.tenantId,
        eventType: COACHING_EVENTS.PREP_FORM_REQUESTED,
        correlationId: event.correlationId ?? undefined,
        payload: {
          workspaceId: payload.workspaceId,
          engagementId: engagement.id,
          sessionId: session.id,
        },
      });
      return;
    }

    if (engagement.offer.prepFormTemplate && !session.prepSubmittedAt) {
      return;
    }

    const meetingLink = await maybeIssueMeetingLink({
      baseUrl: this.env.API_BASE_URL ?? "http://localhost:3000",
      repo: this.repo,
      outbox: this.outbox,
      idGenerator: this.idGenerator,
      clock: this.clock,
      tenantId: event.tenantId,
      workspaceId: payload.workspaceId,
      correlationId: event.correlationId,
      engagement: { ...engagement, invoiceId },
      session,
    });

    if (customer?.email) {
      const message = buildEmailMessage({
        heading: "Your coaching session is confirmed",
        body: [
          `Payment and signature checks are complete for "${buildLocalizedOfferTitle(engagement)}".`,
          `Meeting link: ${meetingLink}`,
        ],
      });
      await this.emailSender.sendEmail({
        tenantId: event.tenantId,
        to: [customer.email],
        subject: "Your coaching session is confirmed",
        html: message.html,
        text: message.text,
        idempotencyKey: `coaching-meeting:${engagement.id}:${session.id}`,
      });
    }
  }

  private async ensureInvoiceIssued(params: {
    event: OutboxEvent;
    payload: CoachingPaymentCapturedEvent;
    engagement: CoachingEngagementRecord & { offer: CoachingOfferRecord };
    payment: CoachingPaymentRecord;
    customerEmail: string | null;
    isBookingCheckout?: boolean;
  }) {
    const { event, payload, engagement, payment, customerEmail } = params;
    const appCtx = {
      tenantId: event.tenantId,
      workspaceId: payload.workspaceId,
      userId: "system",
      correlationId: event.correlationId ?? undefined,
      requestId: `coaching:${engagement.id}:invoice`,
    };
    const paymentMarker = `coaching-payment:${payment.id}`;
    const title = buildLocalizedOfferTitle(engagement);
    console.log("[coaching-invoice] ensure start", {
      engagementId: engagement.id,
      invoiceId: engagement.invoiceId,
      workspaceId: payload.workspaceId,
      paymentId: payment.id,
      paymentStatus: payment.status,
    });

    const resolveInvoice = async (tx?: TransactionContext) => {
      const current = tx
        ? await this.repo.findEngagementById(event.tenantId, payload.workspaceId, engagement.id, tx)
        : engagement;
      if (!current) {
        throw new Error("Coaching engagement was removed during invoice issuance");
      }
      let existingInvoice: InvoiceDto | null = null;
      if (current.invoiceId) {
        const found = await this.invoices.getInvoiceById.execute(
          { invoiceId: current.invoiceId },
          appCtx
        );
        if (!isErr(found)) {
          existingInvoice = found.value.invoice;
        }
      }
      if (!existingInvoice) {
        const found = await this.invoiceRepo.findBySource(
          payload.workspaceId,
          "coaching_engagement",
          engagement.id
        );
        existingInvoice = found ? toInvoiceDto(found) : null;
      }
      const invoiceCreated = !existingInvoice;
      if (!existingInvoice) {
        const created = await this.invoices.createInvoice.execute(
          {
            customerPartyId: current.clientPartyId,
            currency: current.offer.currency,
            legalEntityId: current.legalEntityId ?? undefined,
            paymentMethodId: current.paymentMethodId ?? undefined,
            sourceType: "coaching_engagement",
            sourceId: current.id,
            notes: `Coaching engagement ${current.id}`,
            lineItems: [{ description: title, qty: 1, unitPriceCents: current.offer.priceCents }],
            transaction: tx,
          },
          appCtx
        );
        if (isErr(created)) {
          throw created.error;
        }
        existingInvoice = created.value.invoice;
      }

      if (current.invoiceId !== existingInvoice.id) {
        if (tx) {
          await this.repo.linkIssuedInvoice(
            { ...appCtx, engagementId: current.id },
            existingInvoice.id,
            this.clock.now(),
            tx
          );
        } else {
          await this.repo.updateEngagement({
            ...current,
            invoiceId: existingInvoice.id,
            updatedAt: this.clock.now(),
          });
        }
      }
      return { invoice: existingInvoice, invoiceCreated };
    };

    const resolved = params.isBookingCheckout
      ? await this.uow.withinTransaction(async (tx) => {
          await this.repo.lockInvoiceIssuance({ ...appCtx, engagementId: engagement.id }, tx);
          return resolveInvoice(tx);
        })
      : await resolveInvoice();
    let { invoice } = resolved;

    if (invoice.status === "DRAFT") {
      console.log("[coaching-invoice] finalizing", {
        engagementId: engagement.id,
        invoiceId: invoice.id,
      });
      const finalized = await this.invoices.finalizeInvoice.execute(
        { invoiceId: invoice.id },
        appCtx
      );
      if (isErr(finalized)) {
        console.log("[coaching-invoice] finalize failed", finalized.error);
        throw finalized.error;
      }
      invoice = finalized.value.invoice;
    }

    const pdf = await this.documents.getInvoicePdf.execute(
      { invoiceId: invoice.id, waitMs: 0 },
      appCtx
    );
    if (!isErr(pdf) && pdf.value.documentId) {
      await this.documents.linkDocument.execute(
        {
          documentId: pdf.value.documentId,
          entityType: "COACHING_ENGAGEMENT",
          entityId: engagement.id,
        },
        appCtx
      );
      if (!params.isBookingCheckout) {
        await this.documents.linkDocument.execute(
          {
            documentId: pdf.value.documentId,
            entityType: "PARTY",
            entityId: engagement.clientPartyId,
          },
          appCtx
        );
      }
    }

    if (!(invoice.payments ?? []).some((entry) => entry.note === paymentMarker)) {
      console.log("[coaching-invoice] recording payment", {
        engagementId: engagement.id,
        invoiceId: invoice.id,
        paymentMarker,
      });
      const recorded = await this.invoices.recordPayment.execute(
        {
          invoiceId: invoice.id,
          amountCents: payment.amountCents,
          paidAt: payment.capturedAt?.toISOString() ?? this.clock.now().toISOString(),
          note: paymentMarker,
          idempotencyKey: paymentMarker,
        },
        appCtx
      );
      if (isErr(recorded)) {
        console.log("[coaching-invoice] record payment failed", recorded.error);
        throw recorded.error;
      }
      invoice = recorded.value.invoice;
    }

    if (customerEmail) {
      console.log("[coaching-invoice] sending invoice", {
        engagementId: engagement.id,
        invoiceId: invoice.id,
      });
      const sent = await this.invoices.sendInvoice.execute(
        {
          invoiceId: invoice.id,
          to: customerEmail,
          attachPdf: true,
          locale: engagement.locale,
          idempotencyKey: `coaching-invoice-auto:${engagement.id}:${invoice.id}`,
        },
        appCtx
      );
      if (isErr(sent)) {
        console.log("[coaching-invoice] send failed", sent.error);
        throw sent.error;
      }
    }

    if (resolved.invoiceCreated) {
      await this.outbox.enqueue({
        tenantId: event.tenantId,
        eventType: COACHING_EVENTS.INVOICE_ISSUED,
        correlationId: event.correlationId ?? undefined,
        payload: {
          workspaceId: payload.workspaceId,
          engagementId: engagement.id,
          invoiceId: invoice.id,
        },
      });
    }
    return invoice.id;
  }
}
