import { describe, expect, it, vi } from "vitest";
import { mock } from "vitest-mock-extended";
import { InvoiceEmailRequestedHandler } from "./invoice-email-requested.handler";

type Dependencies = ConstructorParameters<typeof InvoiceEmailRequestedHandler>;
const engagementId = "15fd0ce6-14a3-4b3b-ae70-6bab2388e0b5";
const recipient = "client@example.test";
const event = {
  id: "email-event",
  tenantId: "workspace-id",
  eventType: "invoice.email.requested",
  payload: {
    deliveryId: "delivery-id",
    invoiceId: "invoice-id",
    to: recipient,
    attachPdf: true,
    idempotencyKey: "invoice-delivery/delivery-id",
  },
};

function fixture() {
  const sender = mock<Dependencies[0]>();
  const invoices = mock<Dependencies[1]>();
  const deliveries = mock<Dependencies[2]>();
  const documents = mock<Dependencies[3]>();
  const files = mock<Dependencies[4]>();
  const pdfStorage = mock<Dependencies[5]>();
  const storage = mock<ReturnType<Dependencies[5]["forFile"]>>();
  const checkouts = mock<Dependencies[6]>();
  const invoice = mock<NonNullable<Awaited<ReturnType<Dependencies[1]["findInvoiceWithLines"]>>>>({
    sourceType: "coaching_engagement",
    sourceId: engagementId,
    customerPartyId: "client-party-id",
    number: "INV-001",
    currency: "EUR",
    documentAmountScale: 2,
    dueDate: null,
    billToName: null,
    taxSnapshot: null,
    paymentSnapshot: null,
    paymentDetails: null,
    issuerSnapshot: null,
    legalEntity: null,
    lines: [],
    status: "PAID",
  });
  invoices.findInvoiceWithLines.mockResolvedValue(invoice);
  invoices.findPublicBookingWorkspace.mockResolvedValue({
    tenantId: "tenant-id",
    slug: "coaching-qa",
  });
  deliveries.findById.mockResolvedValue(
    mock({
      invoiceId: event.payload.invoiceId,
      to: recipient,
      status: "QUEUED",
      providerMessageId: null,
    })
  );
  documents.findByTypeAndEntityLink.mockResolvedValue(mock({ id: "document-id", status: "READY" }));
  files.findByDocumentAndKind.mockResolvedValue(
    mock({ objectKey: "ready-invoice.pdf", storageProvider: "s3", bucket: "invoice-archive" })
  );
  pdfStorage.forFile.mockReturnValue(storage);
  storage.headObject.mockResolvedValue({ exists: true });
  storage.createSignedDownloadUrl.mockResolvedValue(
    mock({ url: "https://storage.example.test/invoice.pdf" })
  );
  sender.sendEmail.mockResolvedValue({ providerMessageId: "accepted" });
  checkouts.getByEngagement.mockResolvedValue(
    mock({ clientPartyId: invoice.customerPartyId, clientEmail: recipient })
  );
  const handler = new InvoiceEmailRequestedHandler(
    sender,
    invoices,
    deliveries,
    documents,
    files,
    pdfStorage,
    checkouts,
    { WEB_BASE_URL: "https://app.corely.one" }
  );

  return { handler, invoice, invoices, checkouts, sender, pdfStorage, storage };
}

describe("invoice email client documents link", () => {
  it("uses the existing Corely page and keeps the invoice PDF attached for the verified client", async () => {
    const { handler, checkouts, sender, pdfStorage, storage } = fixture();

    await handler.handle(event);

    expect(pdfStorage.forFile).toHaveBeenCalledWith(
      expect.objectContaining({ storageProvider: "s3", bucket: "invoice-archive" })
    );
    expect(storage.headObject).toHaveBeenCalledWith({
      tenantId: event.tenantId,
      objectKey: "ready-invoice.pdf",
    });
    expect(checkouts.getByEngagement).toHaveBeenCalledWith({
      tenantId: "tenant-id",
      workspaceId: "workspace-id",
      engagementId,
    });
    const message = vi.mocked(sender.sendEmail).mock.calls[0]?.[0];
    const url = `https://app.corely.one/w/coaching-qa/coaching-documents/${engagementId}`;
    expect(message?.html).toContain(`href="${url}"`);
    expect(message?.text).toContain(url);
    expect(message?.attachments).toEqual([
      {
        filename: "Invoice-INV-001.pdf",
        path: "https://storage.example.test/invoice.pdf",
        mimeType: "application/pdf",
      },
    ]);
  });

  it.each([
    "manual invoice",
    "legacy coaching",
    "unpublished workspace",
    "another recipient",
  ] as const)("keeps attachment-only delivery for %s", async (scenario) => {
    const { handler, invoice, invoices, checkouts, sender } = fixture();
    if (scenario === "manual invoice") {
      invoice.sourceType = "manual";
    } else if (scenario === "legacy coaching") {
      checkouts.getByEngagement.mockResolvedValue(null);
    } else if (scenario === "unpublished workspace") {
      invoices.findPublicBookingWorkspace.mockResolvedValue(null);
    } else {
      checkouts.getByEngagement.mockResolvedValue(
        mock({ clientPartyId: invoice.customerPartyId, clientEmail: "another@example.test" })
      );
    }

    await handler.handle(event);

    const message = vi.mocked(sender.sendEmail).mock.calls[0]?.[0];
    expect(message?.html).not.toContain("href=");
    expect(message?.text).toContain("The invoice is attached to this email");
    expect(message?.attachments?.[0]?.filename).toBe("Invoice-INV-001.pdf");
  });
});
