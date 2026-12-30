import React from "react";
import { Inject, Injectable } from "@nestjs/common";
import { InvoicePdfStorage } from "@/shared/infrastructure/invoice-pdf-storage.module";
import {
  PrismaDocumentRepoAdapter,
  PrismaFileRepoAdapter,
  PrismaInvoiceEmailDeliveryAdapter,
} from "@corely/data";
import { PrismaInvoiceEmailRepository } from "./infrastructure/prisma-invoice-email-repository.adapter";
import { EventHandler, OutboxEvent } from "../outbox/event-handler.interface";
import { renderEmail } from "@corely/email-templates";
import { InvoiceEmail, buildInvoiceEmailSubject } from "@corely/email-templates/invoices";
import { mapToInvoiceEmailProps } from "./invoice-email-props.mapper";
import type { CoachingBookingCheckoutStore } from "../../../../coaching-engagements/public";
import type { EnvService } from "@corely/config";
import { EMAIL_SENDER_PORT, INVOICE_DELIVERY_CALLBACK_TAG } from "@corely/kernel";
import type { EmailAttachment, EmailSenderPort, SendEmailRequest } from "@corely/kernel";

const PDF_ATTACH_WAIT_TIMEOUT_MS = 90_000;
const PDF_ATTACH_POLL_MS = 1_500;
const PDF_SIGNED_URL_TTL_SECONDS = 3600;

export type InvoiceEmailRequestedPayload = {
  deliveryId: string;
  invoiceId: string;
  to: string;
  cc?: string[];
  bcc?: string[];
  subject?: string;
  message?: string;
  reminderRevision?: number;
  correlateProviderCallback?: true;
  attachPdf?: boolean;
  locale?: string;
  idempotencyKey: string;
};

@Injectable()
export class InvoiceEmailRequestedHandler implements EventHandler {
  readonly eventType = "invoice.email.requested";

  constructor(
    @Inject(EMAIL_SENDER_PORT) private readonly emailSender: EmailSenderPort,
    private readonly repo: PrismaInvoiceEmailRepository,
    private readonly deliveryRepo: PrismaInvoiceEmailDeliveryAdapter,
    private readonly documentRepo: PrismaDocumentRepoAdapter,
    private readonly fileRepo: PrismaFileRepoAdapter,
    @Inject(InvoicePdfStorage) private readonly pdfStorage: Pick<InvoicePdfStorage, "forFile">,
    private readonly checkouts: Pick<CoachingBookingCheckoutStore, "getByEngagement">,
    private readonly env: Pick<EnvService, "WEB_BASE_URL">
  ) {}

  async handle(event: OutboxEvent): Promise<void> {
    const payload = event.payload as InvoiceEmailRequestedPayload;

    if (!payload || typeof payload !== "object") {
      throw new Error("Invalid payload for invoice.email.requested");
    }

    // 1. Load delivery record
    const delivery = await this.deliveryRepo.findById(event.tenantId, payload.deliveryId);

    if (!delivery || delivery.invoiceId !== payload.invoiceId || delivery.to !== payload.to) {
      throw new Error(`Delivery record not found: ${payload.deliveryId}`);
    }

    if (
      delivery.providerMessageId ||
      delivery.status === "SENT" ||
      delivery.status === "DELIVERED"
    ) {
      await this.repo.markInvoiceAsSent(event.tenantId, payload.invoiceId, new Date());
      return;
    }

    // 2. Load invoice context
    const invoice = await this.repo.findInvoiceWithLines(event.tenantId, payload.invoiceId);

    if (!invoice) {
      throw new Error(`Invoice not found: ${payload.invoiceId}`);
    }
    if (invoice.status === "CANCELED") {
      await this.deliveryRepo.recordSendFailure(
        event.tenantId,
        payload.deliveryId,
        "Invoice was canceled before delivery."
      );
      return;
    }

    // 3. Prepare email template props
    const companyName = this.resolveCompanyName(invoice);
    const viewInvoiceUrl = await this.buildCoachingDocumentsUrl(
      event.tenantId,
      invoice,
      payload.to
    );

    const emailProps = mapToInvoiceEmailProps({
      invoice,
      companyName,
      customMessage: payload.message,
      locale: payload.locale,
      viewInvoiceUrl,
      hasPdfAttachment: Boolean(payload.attachPdf),
    });

    const subject = payload.subject?.trim() || buildInvoiceEmailSubject(emailProps);

    // 4. Render email template
    const { html, text } = await renderEmail(React.createElement(InvoiceEmail, emailProps));

    let acceptedMessageId: string | undefined;
    try {
      let attachments: EmailAttachment[] | undefined;
      if (payload.attachPdf) {
        attachments = [
          await this.resolveInvoicePdfAttachment({
            tenantId: event.tenantId,
            invoiceId: payload.invoiceId,
            invoiceNumber: invoice.number ?? undefined,
          }),
        ];
      }
      const emailRequest: SendEmailRequest = {
        tenantId: event.tenantId,
        to: [payload.to],
        subject,
        html,
        text,
        idempotencyKey: payload.idempotencyKey,
        ...(payload.correlateProviderCallback && {
          tags: [{ name: INVOICE_DELIVERY_CALLBACK_TAG, value: payload.deliveryId }],
        }),
        ...(attachments && { attachments }),
        ...(event.correlationId && { headers: { "X-Correlation-ID": event.correlationId } }),
        ...(payload.cc && { cc: payload.cc }),
        ...(payload.bcc && { bcc: payload.bcc }),
      };

      // Recheck after rendering and waiting for attachments, just before the provider call.
      const isReminder =
        payload.reminderRevision !== undefined ||
        payload.idempotencyKey.startsWith("invoice-reminder/");
      const stopped = isReminder
        ? !(await this.repo.canSendReminder(
            event.tenantId,
            payload.invoiceId,
            payload.reminderRevision
          ))
        : await this.repo.isInvoiceCanceled(event.tenantId, payload.invoiceId);
      if (stopped) {
        await this.deliveryRepo.recordSendFailure(
          event.tenantId,
          payload.deliveryId,
          isReminder
            ? "The invoice changed or was settled before reminder delivery."
            : "Invoice was canceled before delivery."
        );
        return;
      }
      const result = await this.emailSender.sendEmail(emailRequest);
      acceptedMessageId = result.providerMessageId;
      await this.deliveryRepo.recordAcceptedSend(
        event.tenantId,
        payload.deliveryId,
        acceptedMessageId
      );
    } catch (error) {
      if (acceptedMessageId !== undefined) {
        // The provider already accepted this email. Keep it linked even if the invoice changes.
        await this.deliveryRepo.recordAcceptedSend(
          event.tenantId,
          payload.deliveryId,
          acceptedMessageId
        );
      } else {
        const errorMessage = error instanceof Error ? error.message : String(error);
        await this.deliveryRepo.recordSendFailure(event.tenantId, payload.deliveryId, errorMessage);
      }
      throw error; // Re-throw to mark outbox event as failed
    }

    await this.repo.markInvoiceAsSent(event.tenantId, payload.invoiceId, new Date());
  }

  private async resolveInvoicePdfAttachment(params: {
    tenantId: string;
    invoiceId: string;
    invoiceNumber?: string;
  }): Promise<EmailAttachment> {
    const deadline = Date.now() + PDF_ATTACH_WAIT_TIMEOUT_MS;

    while (Date.now() <= deadline) {
      const document = await this.documentRepo.findByTypeAndEntityLink(
        params.tenantId,
        "INVOICE_PDF",
        "INVOICE",
        params.invoiceId
      );

      if (document?.status === "READY") {
        const generatedFile =
          (await this.fileRepo.findByDocumentAndKind(params.tenantId, document.id, "GENERATED")) ??
          (await this.fileRepo.findByDocument(params.tenantId, document.id)).find(
            (file) => file.kind === "GENERATED"
          ) ??
          null;

        if (generatedFile) {
          const storage = this.pdfStorage.forFile(generatedFile);
          const head = await storage.headObject({
            tenantId: params.tenantId,
            objectKey: generatedFile.objectKey,
          });

          if (head.exists) {
            const signed = await storage.createSignedDownloadUrl({
              tenantId: params.tenantId,
              objectKey: generatedFile.objectKey,
              expiresInSeconds: PDF_SIGNED_URL_TTL_SECONDS,
            });
            return {
              filename: this.buildPdfFilename(params.invoiceNumber, params.invoiceId),
              path: signed.url,
              mimeType: "application/pdf",
            };
          }
        }
      }

      await this.sleep(PDF_ATTACH_POLL_MS);
    }

    throw new Error(`Invoice PDF is not ready for attachment: ${params.invoiceId}`);
  }

  private buildPdfFilename(invoiceNumber: string | undefined, invoiceId: string): string {
    const base = (invoiceNumber ?? invoiceId).replace(/[^a-zA-Z0-9._-]/g, "-");
    return `Invoice-${base}.pdf`;
  }

  private async sleep(ms: number): Promise<void> {
    await new Promise<void>((resolve) => setTimeout(resolve, ms));
  }

  private resolveCompanyName(invoice: {
    issuerSnapshot?: unknown;
    legalEntity?: { legalName?: string | null } | null;
  }): string {
    const snapshotName = this.extractIssuerName(invoice.issuerSnapshot);
    if (snapshotName) {
      return snapshotName;
    }

    const legalName = invoice.legalEntity?.legalName;
    if (typeof legalName === "string" && legalName.trim().length > 0) {
      return legalName.trim();
    }

    return "Corely.one";
  }

  private extractIssuerName(issuerSnapshot: unknown): string | undefined {
    if (!issuerSnapshot || typeof issuerSnapshot !== "object") {
      return undefined;
    }

    const maybeName = (issuerSnapshot as { name?: unknown }).name;
    if (typeof maybeName !== "string") {
      return undefined;
    }

    const trimmed = maybeName.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }

  private async buildCoachingDocumentsUrl(
    workspaceId: string,
    invoice: { sourceType: string | null; sourceId: string | null; customerPartyId: string },
    recipient: string
  ): Promise<string | undefined> {
    const { WEB_BASE_URL: baseUrl } = this.env;
    if (invoice.sourceType !== "coaching_engagement" || !invoice.sourceId || !baseUrl) {
      return undefined;
    }
    const workspace = await this.repo.findPublicBookingWorkspace(workspaceId);
    if (!workspace) {
      return undefined;
    }
    const checkout = await this.checkouts.getByEngagement({
      tenantId: workspace.tenantId,
      workspaceId,
      engagementId: invoice.sourceId,
    });
    if (
      !checkout ||
      checkout.clientPartyId !== invoice.customerPartyId ||
      checkout.clientEmail.toLowerCase() !== recipient.toLowerCase()
    ) {
      return undefined;
    }
    const path = `/w/${encodeURIComponent(workspace.slug)}/coaching-documents/${encodeURIComponent(invoice.sourceId)}`;
    return new URL(path, baseUrl).href;
  }
}
