import { afterEach, describe, expect, it, vi } from "vitest";
import { body, fakeRuntime, owner, submitted } from "./vietnamese-einvoice-worker.fixture";
import * as payload from "./vietnamese-einvoice-payload";
import { VietnameseEInvoiceWorkflowService } from "./vietnamese-einvoice-workflow.service";

function workflowFixture() {
  const { config, records, invoices, uow, audit, clock, stored } = fakeRuntime();
  const outbox = { enqueue: vi.fn(async () => {}) };
  const xml = { stage: vi.fn(), register: vi.fn(), read: vi.fn<() => Promise<Buffer | null>>() };
  const workflow = new VietnameseEInvoiceWorkflowService(
    invoices,
    records,
    {
      available: () => true,
      callbackScope: () => ({ ...owner, taxCode: body.seller.taxCode }),
      requireEligibleEntity: async () => ({
        legalEntityId: config.legalEntityId,
        taxCode: body.seller.taxCode,
      }),
      view: () => ({ ...config, providerAvailable: true, environment: "SANDBOX" }),
    },
    xml,
    uow,
    audit,
    outbox,
    clock
  );
  vi.spyOn(payload, "buildVietnameseEInvoicePayload").mockImplementation((_, __, series) => ({
    ...body,
    series,
  }));
  return { workflow, config, stored, outbox, invoices, xml };
}

describe("Vietnamese e-invoice review changes", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("allows a never-started old series to be re-reviewed and requeued on the same RefID", async () => {
    const { workflow, config, stored, outbox } = workflowFixture();
    config.series = "1C26TYY";
    const view = await workflow.getView(owner, true);
    expect(view.canResume).toBeFalsy();
    expect(view.review?.eligible).toBe(true);
    await expect(workflow.dispatch(owner, "issuer", "retry", true)).rejects.toThrow(
      "series changed"
    );

    const reviewed = await workflow.review(
      owner,
      "new reviewer",
      {
        fingerprint: view.review!.fingerprint,
        paymentMethod: "BANK_TRANSFER",
        confirmed: true,
      },
      true
    );
    expect(reviewed.record?.status).toBe("REVIEWED");
    expect(stored.get(owner.invoiceId)).toMatchObject({
      reviewedBy: "new reviewer",
      attemptCount: 0,
      payload: { refId: owner.invoiceId, series: config.series },
    });
    await workflow.dispatch(owner, "issuer", "submit", true);
    expect(outbox.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: { invoiceId: owner.invoiceId, workspaceId: owner.workspaceId, action: "submit" },
      }),
      expect.anything()
    );
  });

  it("keeps an attempted record immutable after switching series", async () => {
    const { workflow, config, stored, invoices } = workflowFixture();
    stored.set(owner.invoiceId, { ...submitted(), attemptCount: 1 });
    config.series = "1C26TYY";
    const view = await workflow.getView(owner, true);
    expect(view.review).toBeNull();
    expect(view.canResume).toBe(false);
    const invoice = (await invoices.findById(owner.workspaceId, owner.invoiceId))!;
    await expect(
      workflow.review(
        owner,
        "new reviewer",
        {
          fingerprint: payload.eInvoiceFingerprint(invoice, config),
          paymentMethod: "BANK_TRANSFER",
          confirmed: true,
        },
        true
      )
    ).rejects.toThrow("already has a reviewed electronic document");
  });

  it("does not offer or verify a second replacement for an accepted correction", async () => {
    const { workflow, stored } = workflowFixture();
    const record = submitted();
    stored.set(owner.invoiceId, {
      ...record,
      attemptCount: 1,
      status: {
        ...record.status,
        status: "ACCEPTED",
        originalInvoiceId: "00000000-0000-4000-8000-000000000022",
        authority: {
          transactionId: "ORIGINAL",
          authorityCode: "CODE",
          number: "00000002",
          series: body.series,
          issueDate: body.issueDate,
        },
        xml: { sha256: "a".repeat(64), sizeBytes: 120, capturedAt: record.status.reviewedAt },
      },
    });
    await expect(workflow.getView(owner, true, true)).resolves.toMatchObject({
      canPrepareReplacement: false,
    });
    await expect(workflow.verifyOriginalForReplacement(owner)).rejects.toThrow("accepted original");
  });

  it("blocks replacement preparation if a historical archive has conflicting invoice numbers", async () => {
    const { workflow, stored, xml } = workflowFixture();
    const record = submitted();
    const bytes = Buffer.from(
      "<HDon><TTChung><SHDon>1</SHDon></TTChung><TTChung><SHDon>2</SHDon></TTChung></HDon>"
    );
    xml.read.mockResolvedValueOnce(bytes);
    stored.set(owner.invoiceId, {
      ...record,
      attemptCount: 1,
      status: {
        ...record.status,
        status: "ACCEPTED",
        authority: {
          transactionId: "ORIGINAL",
          authorityCode: "CODE",
          number: "2",
          series: body.series,
          issueDate: body.issueDate,
        },
        xml: {
          sha256: payload.sha256(bytes),
          sizeBytes: bytes.length,
          capturedAt: record.status.reviewedAt,
        },
      },
    });
    await expect(workflow.verifyOriginalForReplacement(owner)).rejects.toThrow(
      "conflicting invoice numbers"
    );
  });
});
