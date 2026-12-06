import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import { ok } from "@corely/kernel";
import { ClientDocumentBundle } from "./client-document-bundle";

type Dependencies = ConstructorParameters<typeof ClientDocumentBundle>;
const scope = { tenantId: "tenant", workspaceId: "workspace", engagementId: "booking" };
const token = "1".repeat(64);
const now = new Date("2026-12-01T10:00:00Z");
const grant = {
  partyId: "client",
  hash: createHash("sha256").update(token).digest("hex"),
  expiresAt: now.getTime() + 1,
};

async function fixture(savedGrant = grant) {
  const document = await PDFDocument.create();
  document.addPage();
  const bytes = Buffer.from(await document.save());
  const session = {
    prepDocumentId: "prep",
    debriefDocumentId: "debrief",
    coachNoteDocumentId: "note",
  };
  const checkout = { getByEngagement: vi.fn().mockResolvedValue({ clientPartyId: "client" }) };
  const repository = {
    findEngagementById: vi
      .fn()
      .mockResolvedValue({ clientPartyId: "client", invoiceId: "invoice" }),
    listSessions: vi.fn().mockResolvedValue({ items: [session], total: 1 }),
  };
  const storage = {
    get: vi
      .fn()
      .mockImplementation(async (key) =>
        key.key === scope.engagementId && key.scope.includes("workspace:workspace:")
          ? { value: savedGrant }
          : null
      ),
  };
  const documents = {
    proxyDownload: {
      execute: vi.fn().mockResolvedValue(ok({ contentType: "application/pdf", buffer: bytes })),
    },
  };
  const invoices = {
    getInvoiceById: {
      execute: vi.fn().mockResolvedValue(
        ok({
          invoice: {
            number: "I-1",
            issuedAt: now.toISOString(),
            customerPartyId: "another-client",
          },
        })
      ),
    },
  };
  const invoice = { execute: vi.fn() };
  const agreement = { read: vi.fn().mockResolvedValue(bytes) };
  const bundle = new ClientDocumentBundle(
    checkout as unknown as Dependencies[0],
    repository as unknown as Dependencies[1],
    storage as unknown as Dependencies[2],
    documents as unknown as Dependencies[3],
    invoices as unknown as Dependencies[4],
    invoice as unknown as Dependencies[5],
    agreement as unknown as Dependencies[6],
    { now: () => now },
    { sendEmail: vi.fn() }
  );
  return { bundle, documents, invoice, agreement, session };
}

describe("client document allowlist", () => {
  it("downloads an individual document without depending on other artifacts", async () => {
    const { bundle, documents, agreement } = await fixture();
    agreement.read.mockRejectedValue(new Error("Sign storage is unavailable"));

    await expect(bundle.download(scope, token, "preparation")).resolves.toMatchObject({
      filename: "preparation-answers.pdf",
    });
    expect(agreement.read).not.toHaveBeenCalled();
    expect(documents.proxyDownload.execute).toHaveBeenCalledTimes(1);
    expect(documents.proxyDownload.execute).toHaveBeenCalledWith({ documentId: "prep" }, scope);
  });

  it("uses the current submitted document, skipping staff notes and an invoice belonging to another client", async () => {
    const { bundle, documents, invoice, session } = await fixture();
    const first = await bundle.download(scope, token, "bundle");
    expect(await PDFDocument.load(first.bytes).then((pdf) => pdf.getPageCount())).toBe(3);
    expect(invoice.execute).not.toHaveBeenCalled();
    expect(documents.proxyDownload.execute.mock.calls.map(([input]) => input.documentId)).toEqual([
      "prep",
      "debrief",
    ]);
    session.prepDocumentId = "updated-prep";
    await bundle.download(scope, token, "bundle");
    expect(documents.proxyDownload.execute).toHaveBeenCalledWith(
      { documentId: "updated-prep" },
      scope
    );
  });

  it("rejects expired, rotated and cross-booking or cross-workspace grants before reading private artifacts", async () => {
    const { bundle, agreement } = await fixture();
    await expect(bundle.list(scope, "2".repeat(64))).rejects.toMatchObject({ status: 404 });
    await expect(bundle.list({ ...scope, engagementId: "other" }, token)).rejects.toMatchObject({
      status: 404,
    });
    await expect(bundle.list({ ...scope, workspaceId: "other" }, token)).rejects.toMatchObject({
      status: 404,
    });
    const expired = await fixture({ ...grant, expiresAt: now.getTime() });
    await expect(expired.bundle.list(scope, token)).rejects.toMatchObject({ status: 404 });
    expect(agreement.read).not.toHaveBeenCalled();
    expect(expired.agreement.read).not.toHaveBeenCalled();
  });
});
