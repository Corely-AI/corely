import { describe, expect, it, vi } from "vitest";
import type { VietnameseEInvoiceProviderResult } from "../ports/vietnamese-einvoice-provider.port";
import { body, fakeRuntime, owner } from "./vietnamese-einvoice-worker.fixture";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

describe("Vietnamese electronic invoice dispatch rollback", () => {
  it("preserves the prior request's result when a retry never reached MISA", async () => {
    const { audit, clock, config, provider, stored, uow, worker } = fakeRuntime();
    const started = deferred<void>();
    const firstResult = deferred<VietnameseEInvoiceProviderResult>();
    provider.submit.mockImplementationOnce(() => {
      started.resolve();
      return firstResult.promise;
    });

    const first = worker.process(owner, "submit");
    await started.promise;
    // The test's serial transactions allow the dispatch marker to commit before the retry.
    await uow.withinTransaction(async () => {});
    const original = stored.get(owner.invoiceId)!;
    clock.advanceMs(61_000);
    provider.lookup.mockResolvedValueOnce({ status: "NOT_VISIBLE" });
    audit.log.mockImplementationOnce(async () => {
      config.enabled = false;
    });

    try {
      await worker.process(owner, "retry");
      expect(stored.get(owner.invoiceId)).toMatchObject({
        attemptCount: 1,
        lastAttemptAt: original.lastAttemptAt,
        lastAttemptToken: original.lastAttemptToken,
      });
    } finally {
      firstResult.resolve({ status: "REJECTED", code: "InvalidTaxCode" });
      await first;
    }

    expect(provider.submit.mock.calls).toEqual([[body]]);
    expect(stored.get(owner.invoiceId)?.status).toMatchObject({
      status: "REJECTED",
      lastProviderCode: "InvalidTaxCode",
    });
  });

  it("keeps a superseded worker fenced even when a skipped retry restores its attempt", async () => {
    const { audit, clock, config, provider, stored, uow, worker } = fakeRuntime();
    const blocked = deferred<void>();
    const resume = deferred<void>();
    const transaction = uow.withinTransaction.bind(uow);
    let transactions = 0;
    vi.spyOn(uow, "withinTransaction").mockImplementation(async (run) => {
      if (++transactions === 3) {
        blocked.resolve();
        await resume.promise;
      }
      return transaction(run);
    });

    const stalled = worker.process(owner, "submit");
    await blocked.promise;
    const original = stored.get(owner.invoiceId)!;
    clock.advanceMs(61_000);
    provider.lookup.mockResolvedValueOnce({ status: "NOT_VISIBLE" });
    audit.log.mockImplementationOnce(async () => {
      config.enabled = false;
    });

    try {
      await worker.process(owner, "retry");
      expect(stored.get(owner.invoiceId)).toMatchObject({
        attemptCount: 1,
        lastAttemptToken: original.lastAttemptToken,
      });
    } finally {
      config.enabled = true;
      resume.resolve();
      await stalled;
    }

    expect(provider.submit).not.toHaveBeenCalled();
  });
});
