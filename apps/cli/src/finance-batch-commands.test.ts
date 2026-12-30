import assert from "node:assert/strict";
import { test } from "node:test";
import { HttpError, type RequestOptions } from "@corely/api-client";
import {
  financeApiProblem,
  parseFinanceBatchCommand,
  runFinanceBatchCommand,
} from "./finance-batch-commands";

const batchId = "2ebbd21d-6055-49c7-bebd-ecbd42d1cd7a";
const workspace = "sample-workspace";
const bill = { kind: "BILL" as const, id: "sample-bill" };
const claim = { kind: "CLAIM" as const, id: "sample-claim" };
const companyCost = { kind: "CLAIM" as const, id: "sample-company-receipt" };
const revision = "a".repeat(64);
const confirmed = {
  action: "CONFIRM",
  source: claim,
  revision,
  date: "2026-12-10",
  reference: "SYNTHETIC PRIVATE REFERENCE",
  amountMinor: 1250,
  currency: "EUR",
};
const data = (actions = [confirmed], version = 1) => JSON.stringify({ version, actions });
const endpoint = "finance/cli/payment-batches";
const origin = "https://example.test";
const draft = {
  id: batchId,
  version: 1,
  status: "DRAFT",
  createdAt: "2026-12-10T09:00:00.000Z",
  updatedAt: "2026-12-10T09:00:00.000Z",
};
const scopedArgs = ["finance", "batches"];
const confirmArgs = [...scopedArgs, "settlement", "record", batchId];
const preparedLine = {
  source: claim,
  revision,
  state: "STALE",
  holdReason: "STALE",
  spendReasons: [],
  amountMinor: 4500,
  currency: "EUR",
  scale: 2,
};
const safeDetail = {
  manifest: { ...draft, lines: [{ source: claim, revision }] },
  backofficePath: `/finance/payment-batches/${batchId}`,
  subtotals: [],
  lines: [preparedLine],
  latestConfirmationDate: "2026-12-10",
  review: { status: "APPROVED" },
  delivery: { status: "DELIVERED", deliveredAt: "2026-12-10T10:00:00.000Z" },
  reconciliation: {
    lines: [
      {
        source: claim,
        revision,
        currency: "EUR",
        scale: 2,
        outstandingMinor: 4500,
        settledMinor: 1250,
        state: "PARTIAL",
        canConfirm: true,
        scheduledOn: "2026-12-09",
        initiatedOn: "2026-12-10",
        creditVerification: null,
        hasReversal: true,
        payee: "Sensitive sample name",
        evidence: [{ reference: confirmed.reference }],
      },
    ],
  },
};

test("requires explicit workspace, reviewed item versions, stable keys and confirmation", () => {
  assert.throws(() => parseFinanceBatchCommand([...scopedArgs, "list"], {}), { code: "USAGE" });
  assert.throws(() => parseFinanceBatchCommand([...scopedArgs, "list"], { workspace, yes: true }), {
    code: "USAGE",
  });
  assert.throws(
    () =>
      parseFinanceBatchCommand([...scopedArgs, "preview"], {
        workspace,
        sources: "BILL:sample-bill,BILL:sample-bill",
      }),
    { code: "USAGE" }
  );
  assert.throws(
    () =>
      parseFinanceBatchCommand([...scopedArgs, "create"], {
        workspace,
        selection: "BILL:sample-bill",
        yes: true,
        "idempotency-key": "reviewed",
      }),
    { code: "USAGE" }
  );
  assert.throws(
    () =>
      parseFinanceBatchCommand([...scopedArgs, "settlement", "reverse", batchId], {
        workspace,
        data: data(),
        yes: true,
        "idempotency-key": "reviewed",
      }),
    { code: "USAGE" }
  );
  assert.throws(
    () =>
      parseFinanceBatchCommand(confirmArgs, {
        workspace,
        data: data(),
        "idempotency-key": "reviewed",
      }),
    { code: "USAGE" }
  );
  assert.deepEqual(
    parseFinanceBatchCommand([...scopedArgs, "create"], {
      workspace,
      selection: `BILL:sample-bill@${revision}`,
      yes: true,
      "idempotency-key": "reviewed",
    }),
    {
      kind: "create",
      lines: [{ source: bill, revision }],
      key: "reviewed",
    }
  );
});

test("previews an explicit request without reserving it, and prints separate native-currency totals", async () => {
  const command = parseFinanceBatchCommand([...scopedArgs, "preview"], {
    workspace,
    sources: "BILL:sample-bill,CLAIM:sample-claim,CLAIM:sample-company-receipt",
  });
  const line = { state: "READY", revision, holdReason: null, spendReasons: [] };
  const sample = {
    lines: [
      {
        ...line,
        source: bill,
        amountMinor: 32000,
        scale: 0,
        currency: "VND",
        payee: "Sensitive sample name",
      },
      { ...line, source: claim, amountMinor: 1250, scale: 2, currency: "EUR" },
      {
        ...line,
        source: companyCost,
        amountMinor: null,
        scale: null,
        currency: null,
        revision: null,
        state: "INELIGIBLE",
        holdReason: "SOURCE_UNAVAILABLE",
      },
    ],
    subtotals: [
      { amountMinor: 32000, scale: 0, currency: "VND" },
      { amountMinor: 1250, scale: 2, currency: "EUR" },
    ],
  };
  const result = await runFinanceBatchCommand(
    command,
    async (path, request) => {
      assert.equal(path, `${endpoint}/preview`);
      assert.deepEqual(request, { method: "POST", body: { sources: [bill, claim, companyCost] } });
      return sample;
    },
    origin
  );
  assert.match(result.display, /SOURCE_UNAVAILABLE/);
  assert.match(result.display, /32000 VND/);
  assert.match(result.display, /12\.50 EUR/);
  assert.doesNotMatch(JSON.stringify(result), /Sensitive sample name/);
});

test("routes confirmations only, allows replay without stale preflight, and classifies a mixed outcome", async () => {
  const command = parseFinanceBatchCommand(confirmArgs, {
    workspace,
    data: data(),
    yes: true,
    "idempotency-key": "reviewed",
  });
  const observed: Array<Omit<RequestOptions, "url"> | undefined> = [];
  const result = await runFinanceBatchCommand(
    command,
    async (path, request) => {
      assert.equal(path, `${endpoint}/${batchId}/reconciliation/confirm`);
      observed.push(request);
      return {
        results: [
          { source: claim, outcome: "REPLAYED", reason: null, error: confirmed.reference },
          { source: bill, outcome: "REJECTED", reason: "STALE" },
          {
            source: companyCost,
            outcome: "REJECTED",
            reason: "UNRESOLVED",
            error: confirmed.reference,
          },
        ],
      };
    },
    origin
  );
  assert.equal(observed.length, 1);
  assert(observed[0]);
  const { signal, ...request } = observed[0];
  assert(signal instanceof AbortSignal);
  assert.deepEqual(request, {
    method: "POST",
    body: JSON.parse(data()),
    idempotencyKey: "reviewed",
    retry: { maxAttempts: 1 },
  });
  assert.equal(result.exitCode, 3);
  assert.match(result.display, /REPLAYED/);
  assert.match(result.display, /STALE/);
  assert.match(result.display, /UNRESOLVED/);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE REFERENCE/);
});

test("previews a settlement with no writes, and presents approval, delivery, initiation, settlement and reversal independently", async () => {
  const preview = parseFinanceBatchCommand([...scopedArgs, "settlement", "preview", batchId], {
    workspace,
    data: data(),
  });
  const get = parseFinanceBatchCommand([...scopedArgs, "get", batchId], { workspace });
  const generated = [];
  for (const command of [preview, get]) {
    generated.push(
      await runFinanceBatchCommand(
        command,
        async (path, request) => {
          assert.equal(path, `${endpoint}/${batchId}`);
          assert.equal(request, undefined);
          return safeDetail;
        },
        origin
      )
    );
  }
  assert.match(generated[0].display, /READY/);
  assert.match(generated[1].display, /Review status APPROVED/);
  assert.match(generated[1].display, /Message delivery DELIVERED/);
  assert.match(generated[1].display, /initiated 2026-12-10/);
  assert.match(generated[1].display, /reversal recorded/);
  assert.doesNotMatch(JSON.stringify(generated), /PRIVATE REFERENCE|Sensitive sample name/);
  assert.match(generated[1].display, /https:\/\/example\.test\/finance\/payment-batches\//);
});

test("uses the native date limit, rejects actual holds, and permits another partial payment", async () => {
  const scenarios = [
    [preparedLine, confirmed.date, "READY"],
    [preparedLine, "2026-12-11", "UNRESOLVED"],
    [{ ...preparedLine, state: "HELD", holdReason: "SPEND_HOLD" }, confirmed.date, "UNRESOLVED"],
    [
      { ...preparedLine, state: "HELD", holdReason: "CHECK_UNAVAILABLE" },
      confirmed.date,
      "UNRESOLVED",
    ],
    [
      { ...preparedLine, state: "INELIGIBLE", holdReason: "SOURCE_UNAVAILABLE" },
      confirmed.date,
      "UNRESOLVED",
    ],
  ] as const;
  for (const [line, date, expected] of scenarios) {
    const command = parseFinanceBatchCommand([...scopedArgs, "settlement", "preview", batchId], {
      workspace,
      data: data([{ ...confirmed, date }]),
    });
    const result = await runFinanceBatchCommand(
      command,
      async (path, request) => {
        assert.equal(path, `${endpoint}/${batchId}`);
        assert.equal(request, undefined);
        return { ...safeDetail, lines: [line] };
      },
      origin
    );
    assert.match(result.display, new RegExp(`\\t${expected}\\t`));
    assert.equal(result.exitCode, expected === "READY" ? 0 : 3);
  }
});

test("rejects initiated or reversed evidence before sending anything and never retries a lost response", async () => {
  const run = (input: string, callback: Parameters<typeof runFinanceBatchCommand>[1]) =>
    runFinanceBatchCommand(
      parseFinanceBatchCommand(confirmArgs, {
        workspace,
        data: input,
        yes: true,
        "idempotency-key": "retry-only",
      }),
      callback,
      origin
    );
  await assert.rejects(
    run(data([{ ...confirmed, action: "INITIATE" }]), async () => {
      assert.fail("An initiation must not reach the finance CLI API");
    }),
    { code: "USAGE" }
  );
  const browserConfirmation = { ...confirmed, note: "Browser-only note" };
  await assert.rejects(
    run(data([browserConfirmation]), async () => {
      assert.fail("A browser-only field must not reach the finance CLI API");
    }),
    { code: "USAGE" }
  );
  let requests = 0;
  await assert.rejects(
    run(data(), async () => {
      requests++;
      throw new HttpError(confirmed.reference, 502);
    }),
    (error: unknown) => {
      assert(error instanceof Error && "code" in error);
      assert.equal(error.code, "OUTCOME_UNKNOWN");
      assert.doesNotMatch(error.message, /PRIVATE REFERENCE/);
      return true;
    }
  );
  assert.equal(requests, 1);
  for (const status of [null, 502, 503, 504]) {
    const failure = financeApiProblem(new HttpError(confirmed.reference, status));
    assert.equal(failure.code, "UPSTREAM_UNAVAILABLE");
    assert.doesNotMatch(failure.message, /PRIVATE REFERENCE/);
  }
  assert.equal(
    financeApiProblem(new HttpError(confirmed.reference, 404)).code,
    "UNSUPPORTED_SERVER"
  );
  assert.equal(
    financeApiProblem(new HttpError(confirmed.reference, 404, { code: "NOT_FOUND" })).code,
    "FINANCE_UNAVAILABLE"
  );
  assert.doesNotMatch(
    financeApiProblem(new HttpError(confirmed.reference, 403)).message,
    /PRIVATE REFERENCE/
  );
});
