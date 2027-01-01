import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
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
import { CoachingSignedAgreement } from "./coaching-signed-agreement";
import { combineCoachingPdfs, clientPdfNames, type ClientPdfKind } from "./combine-coaching-pdfs";

import {
  ClientDocumentGrantStore,
  type ClientDocumentScope,
} from "../infrastructure/persist/client-document-grant.store";
const grantSchema = z.object({
  partyId: z.string(),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt: z.number(),
});
const grantStateSchema = z.object({
  active: grantSchema.optional(),
  pending: grantSchema.extend({ href: z.string().url() }).optional(),
  rate: z.object({ window: z.number().int(), count: z.number().int().nonnegative() }).optional(),
});
function grantState(value: unknown): z.infer<typeof grantStateSchema> {
  const legacy = grantSchema.safeParse(value);
  if (legacy.success) {
    return { active: legacy.data };
  }
  const state = grantStateSchema.safeParse(value);
  return state.success ? state.data : {};
}
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const grantDurationMs = 30 * 60_000;
const allKinds = ["invoice", "agreement", "preparation", "debrief"] as const;

@Injectable()
export class ClientDocumentBundle {
  constructor(
    private readonly checkout: CoachingBookingCheckoutStore,
    private readonly coaching: PrismaCoachingEngagementRepositoryAdapter,
    private readonly grants: ClientDocumentGrantStore,
    private readonly documents: DocumentsApplication,
    private readonly invoices: InvoicesApplication,
    private readonly invoicePdf: ReadStoredInvoicePdfUseCase,
    private readonly agreement: CoachingSignedAgreement,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(EMAIL_SENDER_PORT) private readonly email: EmailSenderPort
  ) {}

  async sendLink(scope: ClientDocumentScope, email: string, url: URL) {
    const checkout = await this.checkout.getByEngagement(scope);
    if (!checkout || checkout.clientEmail.toLowerCase() !== email.toLowerCase()) {
      return;
    }
    const delivery = await this.grants.withLock(scope, async (tx) => {
      const state = grantState(await this.grants.get(scope, tx));
      const now = this.clock.now().getTime();
      if (state.pending?.partyId === checkout.clientPartyId && state.pending.expiresAt > now) {
        return state.pending;
      }
      const window = Math.floor(now / grantDurationMs);
      const used = state.rate?.window === window ? state.rate.count : 0;
      if (used >= 4) {
        return undefined;
      }
      const token = randomBytes(32).toString("hex");
      const link = new URL(url);
      link.hash = token;
      const pending = {
        hash: hash(token),
        partyId: checkout.clientPartyId,
        expiresAt: now + grantDurationMs,
        href: link.href,
      };
      await this.grants.save(scope, { ...state, pending, rate: { window, count: used + 1 } }, tx);
      return pending;
    });
    if (!delivery) {
      return;
    }

    await this.email.sendEmail({
      tenantId: scope.tenantId,
      to: [checkout.clientEmail],
      subject: "Your coaching session documents",
      text:
        "Open the link to download your documents. This link expires in 30 minutes.\n\n" +
        delivery.href,
      idempotencyKey: "coaching-documents:" + delivery.hash,
    });
    await this.grants.withLock(scope, async (tx) => {
      const state = grantState(await this.grants.get(scope, tx));
      if (state.pending?.hash === delivery.hash) {
        const active = grantSchema.parse({
          ...delivery,
          expiresAt: this.clock.now().getTime() + grantDurationMs,
        });
        await this.grants.save(scope, state.rate ? { active, rate: state.rate } : { active }, tx);
      }
    });
  }

  async list(scope: ClientDocumentScope, token: string) {
    return (await this.available(scope, token)).map(({ kind }) => kind);
  }

  async download(scope: ClientDocumentScope, token: string, kind: ClientPdfKind | "bundle") {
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

  /** Resolves the engagement behind a current client link, or refuses it. */
  async authorize(scope: ClientDocumentScope, token: string) {
    const [entry, checkout, engagement] = await Promise.all([
      this.grants.get(scope),
      this.checkout.getByEngagement(scope),
      this.coaching.findEngagementById(scope.tenantId, scope.workspaceId, scope.engagementId),
    ]);
    const grant = grantState(entry).active;
    if (
      !grant ||
      grant.expiresAt <= this.clock.now().getTime() ||
      !timingSafeEqual(Buffer.from(grant.hash, "hex"), Buffer.from(hash(token), "hex")) ||
      !checkout ||
      !engagement ||
      checkout.clientPartyId !== grant.partyId ||
      engagement.clientPartyId !== grant.partyId
    ) {
      throw new NotFoundException("This document link is unavailable. Request a fresh link.");
    }
    return { checkout, engagement, partyId: grant.partyId };
  }

  private async available(
    scope: ClientDocumentScope,
    token: string,
    kinds: readonly ClientPdfKind[] = allKinds
  ) {
    const { checkout, engagement, partyId } = await this.authorize(scope, token);
    const sessions =
      kinds.includes("preparation") || kinds.includes("debrief")
        ? this.findBookedSessions(scope, Boolean(checkout.programme))
        : Promise.resolve([]);
    const read = {
      invoice: () => this.readInvoice(scope, engagement.invoiceId, partyId),
      agreement: () => this.agreement.read(scope),
      preparation: async () =>
        this.readSubmissions(
          scope,
          "preparation",
          (await sessions).map((session) => session.prepDocumentId)
        ),
      debrief: async () =>
        this.readSubmissions(
          scope,
          "debrief",
          (await sessions).map((session) => session.debriefDocumentId)
        ),
    };
    const candidates = await Promise.allSettled(
      kinds.map(async (kind) => ({ kind, bytes: await read[kind]() }))
    );
    return candidates.flatMap((result) => {
      if (result.status !== "fulfilled" || !result.value.bytes) {
        return [];
      }
      return [{ kind: result.value.kind, bytes: result.value.bytes }];
    });
  }

  private async findBookedSessions(scope: ClientDocumentScope, programme: boolean) {
    const sessions = await this.coaching.listEngagementSessions(scope);
    return programme || sessions.length === 1 ? sessions : [];
  }

  private async readInvoice(scope: ClientDocumentScope, invoiceId: string | null, partyId: string) {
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

  /** Joins the answers of a programme in session order. An unreadable file hides the kind. */
  private async readSubmissions(
    scope: ClientDocumentScope,
    kind: ClientPdfKind,
    documentIds: (string | null)[]
  ) {
    const files = await Promise.all(
      documentIds.flatMap((id) => (id ? [this.readSubmission(scope, id)] : []))
    );
    const readable = files.flatMap((bytes) => (bytes ? [{ kind, bytes }] : []));
    if (!files.length || readable.length !== files.length) {
      return null;
    }
    return readable.length === 1 ? readable[0].bytes : combineCoachingPdfs(readable);
  }

  private async readSubmission(scope: ClientDocumentScope, documentId: string) {
    const result = await this.documents.proxyDownload.execute({ documentId }, scope);
    if (isErr(result) || result.value.contentType !== "application/pdf") {
      return null;
    }
    return result.value.buffer;
  }
}
