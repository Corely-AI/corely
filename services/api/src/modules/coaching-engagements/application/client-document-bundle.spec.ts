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

async function fixture(savedGrant = grant, clock = { now: () => now }) {
  const document = await PDFDocument.create();
  document.addPage();
  const bytes = Buffer.from(await document.save());
  const session = {
    prepDocumentId: "prep",
    debriefDocumentId: "debrief",
    coachNoteDocumentId: "note",
  };
  const checkout = {
    getByEngagement: vi
      .fn()
      .mockResolvedValue({ clientPartyId: "client", clientEmail: "client@example.test" }),
  };
  const repository = {
    findEngagementById: vi
      .fn()
      .mockResolvedValue({ clientPartyId: "client", invoiceId: "invoice" }),
    listEngagementSessions: vi.fn().mockResolvedValue([session]),
  };
  let state: unknown = savedGrant;
  const storage = {
    get: vi
      .fn()
      .mockImplementation(async (key) =>
        key.engagementId === scope.engagementId &&
        key.tenantId === scope.tenantId &&
        key.workspaceId === scope.workspaceId
          ? state
          : undefined
      ),
    withLock: vi.fn().mockImplementation(async (_scope, run) => run({})),
    save: vi.fn().mockImplementation(async (_scope, next) => {
      state = next;
    }),
  };
  const email = { sendEmail: vi.fn() };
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
    clock,
    email
  );
  return {
    bundle,
    checkout,
    repository,
    documents,
    invoice,
    agreement,
    session,
    storage,
    email,
  };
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

  it("keeps preparation and debrief available when Sign storage fails", async () => {
    const { bundle, agreement } = await fixture();
    agreement.read.mockRejectedValue(new Error("Sign storage is unavailable"));
    await expect(bundle.list(scope, token)).resolves.toEqual(["preparation", "debrief"]);
    const combined = await bundle.download(scope, token, "bundle");
    expect(await PDFDocument.load(combined.bytes).then((pdf) => pdf.getPageCount())).toBe(2);
  });

  it("joins the answers of every programme session and hides a kind it cannot read in full", async () => {
    const { bundle, checkout, repository, session, documents } = await fixture();
    repository.listEngagementSessions.mockResolvedValue([
      session,
      { prepDocumentId: null, debriefDocumentId: null },
      { prepDocumentId: "prep-3", debriefDocumentId: null },
    ]);
    // Several sessions without a programme predate per-session appointments and stay hidden.
    await expect(bundle.list(scope, token)).resolves.toEqual(["agreement"]);

    checkout.getByEngagement.mockResolvedValue({
      clientPartyId: "client",
      clientEmail: "client@example.test",
      programme: { sessionCount: 3 },
    });
    const { bytes } = await bundle.download(scope, token, "preparation");
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);

    const read = documents.proxyDownload.execute.getMockImplementation();
    documents.proxyDownload.execute.mockImplementation(async (input) => {
      if (input.documentId === "prep-3") {
        throw new Error("Storage is unavailable");
      }
      return read?.(input);
    });
    await expect(bundle.list(scope, token)).resolves.toEqual(["agreement", "debrief"]);
  });

  it("retries failed email with the same grant and leaves the prior link usable until success", async () => {
    const { bundle, email, storage } = await fixture();
    const url = new URL("https://example.test/booking/documents");
    email.sendEmail.mockRejectedValue(new Error("Email provider is unavailable"));
    for (let attempt = 0; attempt < 4; attempt++) {
      await expect(bundle.sendLink(scope, "client@example.test", url)).rejects.toThrow(
        "Email provider is unavailable"
      );
      await expect(bundle.list(scope, token)).resolves.toContain("preparation");
    }
    expect(storage.save).toHaveBeenCalledTimes(1);
    const first = email.sendEmail.mock.calls[0][0];
    const issuedToken = first.text.split("#").at(-1);
    await expect(bundle.list(scope, issuedToken)).rejects.toMatchObject({ status: 404 });

    email.sendEmail.mockResolvedValue({ provider: "test", providerMessageId: "message" });
    await bundle.sendLink(
      scope,
      "client@example.test",
      new URL("https://example.test/booking/changed-slug")
    );
    expect(email.sendEmail.mock.calls.map(([message]) => message.idempotencyKey)).toEqual(
      Array(5).fill(first.idempotencyKey)
    );
    expect(email.sendEmail.mock.calls[4][0].text).toBe(first.text);
    expect(storage.save).toHaveBeenCalledTimes(2);
    const active = storage.save.mock.calls[1][1];
    expect(active.pending).toBeUndefined();
    expect(active.rate.count).toBe(1);
    await expect(bundle.list(scope, issuedToken)).resolves.toContain("preparation");
    await expect(bundle.list(scope, token)).rejects.toMatchObject({ status: 404 });
  });

  it("starts the grant lifetime after email delivery finishes", async () => {
    let time = now;
    const { bundle, email } = await fixture(grant, { now: () => time });
    email.sendEmail.mockImplementation(async () => {
      time = new Date(now.getTime() + 31 * 60_000);
    });
    await bundle.sendLink(
      scope,
      "client@example.test",
      new URL("https://example.test/booking/documents")
    );
    const issuedToken = email.sendEmail.mock.calls[0][0].text.split("#").at(-1);
    await expect(bundle.list(scope, issuedToken)).resolves.toContain("preparation");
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
