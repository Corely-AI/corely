import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaExtKvAdapter } from "@corely/data";
import {
  CLOCK_PORT_TOKEN,
  EMAIL_SENDER_PORT,
  isErr,
  type ClockPort,
  type EmailSenderPort,
} from "@corely/kernel";
import { z } from "zod";
import { DocumentsApplication, ReadStoredInvoicePdfUseCase } from "../../documents/public";
import { InvoicesApplication } from "../../invoices/public";
import { PrismaCoachingEngagementRepositoryAdapter } from "../infrastructure/persist/prisma-coaching-engagement-repository.adapter";
import { CoachingBookingCheckoutStore } from "../infrastructure/persist/coaching-booking-checkout.store";
import { CoachingSignedAgreement } from "./paid-coaching-booking-resolution";
import { combineCoachingPdfs, clientPdfNames, type ClientPdfKind } from "./combine-coaching-pdfs";

type BookingScope = { tenantId: string; workspaceId: string; engagementId: string };
const grantSchema = z.object({
  partyId: z.string(),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt: z.number(),
});
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const grantDurationMs = 30 * 60_000;
const allKinds = ["invoice", "agreement", "preparation", "debrief"] as const;

@Injectable()
export class ClientDocumentBundle {
  constructor(
    private readonly checkout: CoachingBookingCheckoutStore,
    private readonly coaching: PrismaCoachingEngagementRepositoryAdapter,
    private readonly storage: PrismaExtKvAdapter,
    private readonly documents: DocumentsApplication,
    private readonly invoices: InvoicesApplication,
    private readonly invoicePdf: ReadStoredInvoicePdfUseCase,
    private readonly agreement: CoachingSignedAgreement,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(EMAIL_SENDER_PORT) private readonly email: EmailSenderPort
  ) {}

  async sendLink(scope: BookingScope, email: string, url: URL) {
    const checkout = await this.checkout.getByEngagement(scope);
    if (!checkout || checkout.clientEmail.toLowerCase() !== email.toLowerCase()) {
      return;
    }
    const key = this.grantKey(scope);
    if (
      !(await this.storage.claimFixedWindow(
        { ...key, scope: key.scope + ":rate" },
        4,
        grantDurationMs
      ))
    ) {
      return;
    }
    const token = randomBytes(32).toString("hex");
    const digest = hash(token);
    await this.storage.set({
      ...key,
      value: {
        hash: digest,
        partyId: checkout.clientPartyId,
        expiresAt: this.clock.now().getTime() + grantDurationMs,
      },
    });
    url.hash = token;
    await this.email.sendEmail({
      tenantId: scope.tenantId,
      to: [checkout.clientEmail],
      subject: "Your coaching session documents",
      text: "Open the link to download your documents. This link expires in 30 minutes.\n\n" + url,
      idempotencyKey: "coaching-documents:" + digest,
    });
  }

  async list(scope: BookingScope, token: string) {
    return (await this.available(scope, token)).map(({ kind }) => kind);
  }

  async download(scope: BookingScope, token: string, kind: ClientPdfKind | "bundle") {
    const files = await this.available(scope, token, kind === "bundle" ? allKinds : [kind]);
    if (kind === "bundle" && files.length) {
      return {
        bytes: await combineCoachingPdfs(files),
        filename: "coaching-session-documents.pdf",
      };
    }
    const document = files.find((file) => file.kind === kind);
    if (!document) {
      throw new NotFoundException("The selected document is unavailable.");
    }
    return { bytes: document.bytes, filename: clientPdfNames[document.kind] };
  }

  private async available(
    scope: BookingScope,
    token: string,
    kinds: readonly ClientPdfKind[] = allKinds
  ) {
    const [entry, checkout, engagement] = await Promise.all([
      this.storage.get(this.grantKey(scope)),
      this.checkout.getByEngagement(scope),
      this.coaching.findEngagementById(scope.tenantId, scope.workspaceId, scope.engagementId),
    ]);
    const grant = grantSchema.safeParse(entry?.value);
    if (
      !grant.success ||
      grant.data.expiresAt <= this.clock.now().getTime() ||
      !timingSafeEqual(Buffer.from(grant.data.hash, "hex"), Buffer.from(hash(token), "hex")) ||
      !checkout ||
      !engagement ||
      checkout.clientPartyId !== grant.data.partyId ||
      engagement.clientPartyId !== grant.data.partyId
    ) {
      throw new NotFoundException("This document link is unavailable. Request a fresh link.");
    }

    const session =
      kinds.includes("preparation") || kinds.includes("debrief")
        ? this.findBookedSession(scope)
        : Promise.resolve(undefined);
    const partyId = grant.data.partyId;
    const read = {
      invoice: () => this.readInvoice(scope, engagement.invoiceId, partyId),
      agreement: () => this.agreement.read(scope),
      preparation: async () => this.readSubmission(scope, (await session)?.prepDocumentId),
      debrief: async () => this.readSubmission(scope, (await session)?.debriefDocumentId),
    };
    const candidates = await Promise.all(
      kinds.map(async (kind) => ({ kind, bytes: await read[kind]() }))
    );
    return candidates.flatMap(({ kind, bytes }) => (bytes ? [{ kind, bytes }] : []));
  }

  private async findBookedSession(scope: BookingScope) {
    const sessions = await this.coaching.listSessions(
      scope.tenantId,
      scope.workspaceId,
      { engagementId: scope.engagementId },
      { page: 1, pageSize: 1 }
    );
    return sessions.total === 1 ? sessions.items[0] : undefined;
  }

  private async readInvoice(scope: BookingScope, invoiceId: string | null, partyId: string) {
    if (!invoiceId) {
      return null;
    }
    const result = await this.invoices.getInvoiceById.execute({ invoiceId }, scope);
    if (isErr(result)) {
      return null;
    }
    const { invoice } = result.value;
    if (invoice.customerPartyId !== partyId || !invoice.number || !invoice.issuedAt) {
      return null;
    }
    try {
      const { bytes } = await this.invoicePdf.execute(scope.workspaceId, invoiceId, {
        number: invoice.number,
        issuedAt: new Date(invoice.issuedAt),
      });
      return bytes;
    } catch {
      return null;
    }
  }

  private async readSubmission(scope: BookingScope, documentId?: string | null) {
    if (!documentId) {
      return null;
    }
    const result = await this.documents.proxyDownload.execute({ documentId }, scope);
    if (isErr(result) || result.value.contentType !== "application/pdf") {
      return null;
    }
    return result.value.buffer;
  }

  private grantKey(scope: BookingScope) {
    return {
      tenantId: scope.tenantId,
      moduleId: "coaching-engagements",
      scope: "workspace:" + scope.workspaceId + ":client-documents",
      key: scope.engagementId,
    };
  }
}
