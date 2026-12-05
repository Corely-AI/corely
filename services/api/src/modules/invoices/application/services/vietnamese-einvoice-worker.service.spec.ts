import { beforeEach, describe, expect, it, vi } from "vitest";
import { unwrap } from "@corely/kernel";
import {
  VietnameseEInvoiceProviderUncertain,
  type VietnameseEInvoiceProviderResult,
} from "../ports/vietnamese-einvoice-provider.port";
import { sha256 } from "./vietnamese-einvoice-payload";
import {
  body,
  fakeRuntime,
  initialDate,
  makeXml,
  owner,
  replacementOwner,
  submitted,
} from "./vietnamese-einvoice-worker.fixture";

describe("Vietnamese electronic invoice worker", () => {
  let runtime: ReturnType<typeof fakeRuntime>;
  beforeEach(() => {
    runtime = fakeRuntime();
  });

  it("reconciles delayed acceptance after timeout and duplicate notifications without resubmitting", async () => {
    const { provider, stored, worker, archived } = runtime;
    provider.submit.mockRejectedValueOnce(new VietnameseEInvoiceProviderUncertain());
    await expect(worker.process(owner, "submit")).rejects.toThrow(
      "Reconcile with the original reference"
    );
    expect(stored.get(owner.invoiceId)).toMatchObject({
      attemptCount: 1,
      status: { status: "SUBMITTED" },
    });
    provider.lookup.mockResolvedValueOnce({ status: "NOT_VISIBLE" });
    await worker.process(owner, "submit");
    expect(stored.get(owner.invoiceId)?.status.lastProviderCode).toBe("AWAITING_PROVIDER");
    const originalXml = makeXml("00000217");
    provider.lookup.mockResolvedValue({
      status: "ACCEPTED",
      transactionId: "ORIGINAL_TX",
      authorityCode: "ORIGINAL_CODE",
    });
    provider.downloadXml.mockResolvedValue(originalXml);
    await Promise.all([worker.process(owner, "reconcile"), worker.process(owner, "reconcile")]);
    expect(provider.submit).toHaveBeenCalledTimes(1);
    expect(archived.get(owner.invoiceId)).toEqual(originalXml);
    expect(stored.get(owner.invoiceId)?.status).toMatchObject({
      status: "ACCEPTED",
      authority: { authorityCode: "ORIGINAL_CODE", number: "00000217" },
      xml: { sha256: sha256(originalXml) },
    });
  });

  it("retries at most once after checking an invisible provider record with the same RefID and preserves rejection", async () => {
    const { provider, stored, clock, worker } = runtime;
    provider.submit.mockRejectedValueOnce(new VietnameseEInvoiceProviderUncertain());
    await expect(worker.process(owner, "submit")).rejects.toThrow("MISA has not confirmed");
    provider.lookup.mockResolvedValue({ status: "NOT_VISIBLE" });
    await worker.process(owner, "retry");
    expect(provider.submit).toHaveBeenCalledTimes(1);
    clock.advanceMs(61_000);
    provider.submit.mockResolvedValueOnce({ status: "REJECTED", code: "InvalidTaxCode" });
    await Promise.all([worker.process(owner, "retry"), worker.process(owner, "retry")]);
    expect(provider.submit.mock.calls.map(([payload]) => payload.refId)).toEqual([
      owner.invoiceId,
      owner.invoiceId,
    ]);
    expect(provider.lookup.mock.calls).toEqual([
      [owner.invoiceId],
      [owner.invoiceId],
      [owner.invoiceId],
    ]);
    expect(stored.get(owner.invoiceId)?.status).toMatchObject({
      status: "REJECTED",
      lastProviderCode: "InvalidTaxCode",
    });
  });

  it("keeps a paused first submission untouched and resumes it without looking up an unsent reference", async () => {
    const { provider, stored, worker, config } = runtime;
    config.enabled = false;
    await worker.process(owner, "submit");
    await worker.process(owner, "reconcile");
    await worker.process(owner, "retry");
    expect(provider.lookup).not.toHaveBeenCalled();
    expect(provider.submit).not.toHaveBeenCalled();
    expect(stored.get(owner.invoiceId)?.attemptCount).toBe(0);

    config.enabled = true;
    provider.submit.mockResolvedValueOnce({ status: "REJECTED", code: "Synthetic rejection" });
    await worker.process(owner, "submit");
    expect(provider.submit).toHaveBeenCalledWith(body);
  });

  it("does not use a lookup started before the retry interval elapsed", async () => {
    const { provider, stored, clock, worker } = runtime;
    provider.submit.mockRejectedValueOnce(new VietnameseEInvoiceProviderUncertain());
    await expect(worker.process(owner, "submit")).rejects.toThrow("Reconcile");
    clock.advanceMs(59_000);
    provider.lookup.mockImplementationOnce(async () => {
      clock.advanceMs(2_000);
      return { status: "NOT_VISIBLE" };
    });
    await worker.process(owner, "retry");
    expect(provider.submit).toHaveBeenCalledTimes(1);
    expect(stored.get(owner.invoiceId)?.attemptCount).toBe(1);

    provider.lookup.mockResolvedValueOnce({ status: "NOT_VISIBLE" });
    provider.submit.mockResolvedValueOnce({ status: "REJECTED" });
    await worker.process(owner, "retry");
    expect(provider.submit).toHaveBeenCalledTimes(2);
    expect(stored.get(owner.invoiceId)?.attemptCount).toBe(2);
  });

  it("records a skipped claim at Vietnam midnight without attempting the provider request", async () => {
    const { provider, stored, worker, clock, audit, cancel } = runtime;
    clock.advanceMs(Date.parse("2026-11-28T16:59:59Z") - initialDate.getTime());
    audit.log.mockImplementationOnce(async () => {
      clock.advanceMs(2_000);
    });
    await worker.process(owner, "submit");
    expect(provider.submit).not.toHaveBeenCalled();
    expect(provider.lookup).not.toHaveBeenCalled();
    expect(stored.get(owner.invoiceId)).toMatchObject({ attemptCount: 0 });
    expect(stored.get(owner.invoiceId)?.lastAttemptAt).toBeUndefined();
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "invoice.vn-einvoice.provider-request-skipped",
        metadata: expect.objectContaining({ reason: "ISSUE_DATE_PASSED" }),
      }),
      expect.anything()
    );
    expect(unwrap(await cancel.execute({ invoiceId: owner.invoiceId }, owner)).invoice.status).toBe(
      "CANCELED"
    );
  });

  it("rechecks the invoice when cancellation commits after the worker reads its queued record", async () => {
    const { provider, worker, cancel, records } = runtime;
    let read!: () => void;
    let release!: () => void;
    const workerRead = new Promise<void>((resolve) => (read = resolve));
    const keepStale = new Promise<void>((resolve) => (release = resolve));
    const get = records.get.bind(records);
    vi.spyOn(records, "get").mockImplementationOnce(async (target) => {
      const queued = await get(target);
      read();
      await keepStale;
      return queued;
    });
    const processing = worker.process(owner, "submit");
    await workerRead;
    try {
      expect(
        unwrap(await cancel.execute({ invoiceId: owner.invoiceId }, owner)).invoice.status
      ).toBe("CANCELED");
    } finally {
      release();
    }
    await processing;
    expect(provider.submit).not.toHaveBeenCalled();
    expect(records.lock).toHaveBeenCalledTimes(2);
  });

  it.each(["pause", "new series"])(
    "honors a workspace %s while the durable attempt commits",
    async (change) => {
      const { provider, worker, config, stored, audit } = runtime;
      audit.log.mockImplementationOnce(async () => {
        if (change === "pause") {
          config.enabled = false;
        } else {
          config.series = "1C26TYY";
        }
      });
      await worker.process(owner, "submit");
      expect(provider.submit).not.toHaveBeenCalled();
      expect(provider.lookup).not.toHaveBeenCalled();
      expect(stored.get(owner.invoiceId)).toMatchObject({ attemptCount: 0 });
    }
  );

  it("fences an old provider start after a newer attempt has won", async () => {
    const { provider, worker, clock, uow, stored, records } = runtime;
    const save = vi.spyOn(records, "save");
    let blockStart!: () => void;
    let releaseStart!: () => void;
    const beforeStart = new Promise<void>((resolve) => (blockStart = resolve));
    const holdStart = new Promise<void>((resolve) => (releaseStart = resolve));
    const transaction = uow.withinTransaction.bind(uow);
    let transactions = 0;
    vi.spyOn(uow, "withinTransaction").mockImplementation(async (run) => {
      if (++transactions === 3) {
        blockStart();
        await holdStart;
      }
      return transaction(run);
    });

    const stalled = worker.process(owner, "submit");
    await beforeStart;
    try {
      clock.advanceMs(61_000);
      provider.lookup
        .mockResolvedValueOnce({ status: "NOT_VISIBLE" })
        .mockResolvedValueOnce({ status: "SUBMITTED" });
      provider.submit.mockResolvedValue({ status: "SUBMITTED" });
      await worker.process(owner, "retry");
    } finally {
      releaseStart();
    }
    await stalled;
    expect(
      save.mock.calls.some(([, record]) => record.attemptCount > 0 && record.pendingAttempt)
    ).toBe(false);
    expect(provider.lookup.mock.calls).toEqual([[owner.invoiceId], [owner.invoiceId]]);
    expect(provider.submit.mock.calls).toEqual([[body]]);
    expect(stored.get(owner.invoiceId)).toMatchObject({
      attemptCount: 2,
      status: { status: "SUBMITTED" },
    });
  });

  it("discards a retry lookup started before a stalled provider request begins", async () => {
    const { provider, worker, clock, uow, stored } = runtime;
    let blockStart!: () => void;
    let releaseStart!: () => void;
    const beforeStart = new Promise<void>((resolve) => (blockStart = resolve));
    const holdStart = new Promise<void>((resolve) => (releaseStart = resolve));
    const transaction = uow.withinTransaction.bind(uow);
    let transactions = 0;
    vi.spyOn(uow, "withinTransaction").mockImplementation(async (run) => {
      if (++transactions === 3) {
        blockStart();
        await holdStart;
      }
      return transaction(run);
    });
    let startedLookup!: () => void;
    let completeLookup!: (result: VietnameseEInvoiceProviderResult) => void;
    const lookupStarted = new Promise<void>((resolve) => (startedLookup = resolve));
    const lookupResult = new Promise<VietnameseEInvoiceProviderResult>(
      (resolve) => (completeLookup = resolve)
    );
    provider.lookup.mockImplementationOnce(() => {
      startedLookup();
      return lookupResult;
    });
    provider.submit.mockRejectedValueOnce(new VietnameseEInvoiceProviderUncertain());

    const stalled = worker.process(owner, "submit");
    const initialRequest = expect(stalled).rejects.toThrow("Reconcile");
    await beforeStart;
    clock.advanceMs(61_000);
    const retry = worker.process(owner, "retry");
    await lookupStarted;
    releaseStart();
    try {
      await initialRequest;
    } finally {
      completeLookup({ status: "NOT_VISIBLE" });
    }
    await retry;
    expect(provider.submit.mock.calls).toEqual([[body]]);
    expect(stored.get(owner.invoiceId)).toMatchObject({
      attemptCount: 1,
      lastAttemptAt: clock.now().toISOString(),
      status: { status: "SUBMITTED" },
    });
  });

  it("can cancel a reserved but unstarted first submission after the issue date", async () => {
    const { provider, worker, stored, clock, cancel } = runtime;
    stored.set(owner.invoiceId, { ...submitted(), pendingAttempt: "abandoned reservation" });
    clock.advanceMs(24 * 60 * 60 * 1000);
    await worker.process(owner, "submit");
    expect(unwrap(await cancel.execute({ invoiceId: owner.invoiceId }, owner)).invoice.status).toBe(
      "CANCELED"
    );
    expect(provider.submit).not.toHaveBeenCalled();
    expect(provider.lookup).not.toHaveBeenCalled();
  });

  it("keeps an accepted invoice in reconciliation until the archive has an authority number", async () => {
    const { provider, stored, worker, archived } = runtime;
    const accepted = {
      status: "ACCEPTED",
      transactionId: "ACCEPTED_TX",
      authorityCode: "CODE",
    } as const;
    const xml = Buffer.from(
      "<HDon><!-- <TTChung><SHDon>11111111</SHDon></TTChung> --><TTChung/></HDon>"
    );
    provider.submit.mockResolvedValueOnce(accepted);
    provider.downloadXml.mockResolvedValue(xml);
    provider.lookup.mockResolvedValueOnce(accepted);
    await expect(worker.process(owner, "submit")).rejects.toThrow("Reconcile");
    expect(archived.has(owner.invoiceId)).toBe(false);
    expect(stored.get(owner.invoiceId)?.status).toMatchObject({ status: "ACCEPTED" });
    expect(stored.get(owner.invoiceId)?.status.xml).toBeUndefined();

    provider.lookup.mockResolvedValueOnce({ ...accepted, number: "00000217" });
    await worker.process(owner, "reconcile");
    expect(archived.get(owner.invoiceId)).toEqual(xml);
    expect(stored.get(owner.invoiceId)?.status.authority?.number).toBe("00000217");
  });

  it.each([
    {
      content: "<TTChung><SHDon>12<![CDATA[34]]></SHDon></TTChung>",
      number: "00001234",
      canArchive: true,
    },
    {
      content: "<TTChung><SHDon>217</SHDon></TTChung><TTChung><SHDon>218</SHDon></TTChung>",
      number: undefined,
      canArchive: false,
    },
  ])(
    "requires a single matching number in the accepted XML",
    async ({ content, number, canArchive }) => {
      const { provider, worker, archived, stored } = runtime;
      const accepted = {
        status: "ACCEPTED",
        transactionId: "ACCEPTED_TX",
        authorityCode: "CODE",
        number,
      } as const;
      const xml = Buffer.from(`<HDon>${content}</HDon>`);
      provider.submit.mockResolvedValueOnce(accepted);
      provider.downloadXml.mockResolvedValueOnce(xml);
      provider.lookup.mockResolvedValueOnce({ ...accepted, number: "218" });

      if (canArchive) {
        await worker.process(owner, "submit");
        expect(archived.get(owner.invoiceId)).toEqual(xml);
        expect(stored.get(owner.invoiceId)?.status.authority?.number).toBe("1234");
      } else {
        await expect(worker.process(owner, "submit")).rejects.toThrow("Reconcile");
        expect(archived.has(owner.invoiceId)).toBe(false);
        expect(stored.get(owner.invoiceId)?.status.xml).toBeUndefined();
      }
      expect(provider.lookup).not.toHaveBeenCalled();
    }
  );

  it("blocks cancellation while a claimed provider request is in flight and after acceptance", async () => {
    const { provider, worker, cancel, invoices, records } = runtime;
    let startRequest!: () => void;
    let finishRequest!: (result: VietnameseEInvoiceProviderResult) => void;
    const requestStarted = new Promise<void>((resolve) => (startRequest = resolve));
    const result = new Promise<VietnameseEInvoiceProviderResult>(
      (resolve) => (finishRequest = resolve)
    );
    provider.submit.mockImplementationOnce(() => {
      startRequest();
      return result;
    });
    provider.downloadXml.mockResolvedValueOnce(makeXml("00000217"));
    const processing = worker.process(owner, "submit");
    await requestStarted;
    try {
      expect(await cancel.execute({ invoiceId: owner.invoiceId }, owner)).toMatchObject({
        ok: false,
        error: { message: expect.stringContaining("Reconcile") },
      });
      expect(await invoices.findById(owner.workspaceId, owner.invoiceId)).toMatchObject({
        status: "ISSUED",
      });
    } finally {
      finishRequest({ status: "ACCEPTED", transactionId: "ACCEPTED_TX", authorityCode: "CODE" });
    }
    await processing;
    expect(await cancel.execute({ invoiceId: owner.invoiceId }, owner)).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("electronic correction workflow") },
    });
    expect(records.lock).toHaveBeenCalled();
  });

  it("fails active drain work when sandbox access is unavailable and archives after access returns", async () => {
    const { provider, worker, access, archived, stored } = runtime;
    provider.submit.mockRejectedValueOnce(new VietnameseEInvoiceProviderUncertain());
    await expect(worker.process(owner, "submit")).rejects.toThrow("Reconcile");
    access.available = false;
    await expect(worker.process(owner, "reconcile")).rejects.toThrow("Reconcile");
    expect(provider.lookup).not.toHaveBeenCalled();

    access.available = true;
    provider.lookup.mockImplementationOnce(async () => {
      access.available = false;
      return { status: "ACCEPTED", transactionId: "ACCEPTED_TX", authorityCode: "CODE" };
    });
    await expect(worker.process(owner, "reconcile")).rejects.toThrow("Reconcile");
    expect(stored.get(owner.invoiceId)?.status).toMatchObject({ status: "ACCEPTED" });
    expect(provider.downloadXml).not.toHaveBeenCalled();

    access.available = true;
    const xml = makeXml("00000217");
    provider.downloadXml.mockResolvedValueOnce(xml);
    await worker.process(owner, "reconcile");
    expect(archived.get(owner.invoiceId)).toEqual(xml);
    expect(provider.submit).toHaveBeenCalledTimes(1);
  });

  it("pauses sending while allowing original capture and a linked replacement to retain the original XML", async () => {
    const { provider, stored, worker, config, archived } = runtime;
    config.series = "1C26TYY";
    await worker.process(owner, "submit");
    expect(provider.submit).not.toHaveBeenCalled();
    config.series = body.series;
    config.enabled = false;
    provider.lookup.mockResolvedValue({ status: "SUBMITTED" });
    await worker.process(owner, "submit");
    expect(provider.submit).not.toHaveBeenCalled();
    stored.set(owner.invoiceId, { ...submitted(), attemptCount: 1 });
    const originalXml = makeXml("00000217");
    provider.lookup.mockResolvedValueOnce({
      status: "ACCEPTED",
      transactionId: "ORIGINAL_TX",
      authorityCode: "ORIGINAL_CODE",
    });
    provider.downloadXml.mockResolvedValueOnce(originalXml);
    await worker.process(owner, "reconcile");
    expect(archived.get(owner.invoiceId)).toEqual(originalXml);
    config.enabled = true;
    const replacement = submitted(replacementOwner);
    replacement.status.originalInvoiceId = owner.invoiceId;
    replacement.payload.replaces = {
      issueDate: body.issueDate,
      number: "00000217",
      reason: "Synthetic correction",
      series: body.series,
    };
    stored.set(replacementOwner.invoiceId, replacement);
    const replacementXml = makeXml("00000218");
    provider.submit.mockResolvedValueOnce({ status: "SUBMITTED", transactionId: "REPLACEMENT_TX" });
    provider.lookup
      .mockResolvedValueOnce({
        status: "ACCEPTED",
        transactionId: "REPLACEMENT_TX",
        authorityCode: "REPLACEMENT_CODE",
        referenceType: 0,
      })
      .mockResolvedValueOnce({
        status: "ACCEPTED",
        transactionId: "REPLACEMENT_TX",
        authorityCode: "REPLACEMENT_CODE",
        referenceType: 1,
      });
    provider.downloadXml.mockResolvedValueOnce(replacementXml);
    await expect(worker.process(replacementOwner, "submit")).rejects.toThrow("Reconcile");
    expect(stored.get(owner.invoiceId)?.status.replacedByInvoiceId).toBeUndefined();
    await worker.process(replacementOwner, "reconcile");
    expect(stored.get(owner.invoiceId)?.status.replacedByInvoiceId).toBe(
      replacementOwner.invoiceId
    );
    expect(stored.get(replacementOwner.invoiceId)?.status).toMatchObject({
      status: "ACCEPTED",
      originalInvoiceId: owner.invoiceId,
    });
    expect(archived.get(owner.invoiceId)).toEqual(originalXml);
    expect(archived.get(replacementOwner.invoiceId)).toEqual(replacementXml);
  });
});
