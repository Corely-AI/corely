import { strict as assert } from "node:assert";
import { test } from "node:test";
import { HttpError } from "@corely/api-client";
import type { FinanceInboxItem } from "@corely/contracts";
import { CliError } from "./errors";
import { parseFinanceInboxCommand, runFinanceInboxCommand } from "./finance-inbox-commands";

const sources = {
  VENDOR_BILL: "AVAILABLE",
  CLAIM: "FAILED",
  RECEIPT_DRAFT: "UNAVAILABLE",
  EXPENSE: "AVAILABLE",
} as const;
const item: FinanceInboxItem = {
  source: "VENDOR_BILL",
  id: "shared-id",
  revision: "2026-03-20T14:00:00.000Z",
  label: "Synthetic invoice",
  counterparty: "Synthetic supplier",
  date: "2026-03-20",
  amountMinor: 12000,
  outstandingMinor: 6000,
  currency: "VND",
  amountScale: 0,
  nextAction: "RECORD_PAYMENT",
  responsibleRole: "FINANCE",
  overdue: true,
  reviewStatus: "APPROVED",
  paymentStatus: "PARTIAL",
  filingStatus: null,
};
const listFlags = {
  workspace: "warehouse",
  source: "vendor-bill",
  action: "record-payment",
  "from-date": "2026-03-01",
  "to-date": "2026-03-31",
  cursor: "opaque+a/b",
};
const finance = (...parts: string[]) => ["finance", "inbox", ...parts];
const isError = (code: string) => (error: unknown) =>
  error instanceof CliError && error.code === code;

test("requires explicit workspace and rejects mutation flags, invalid dates and references", () => {
  assert.throws(() => parseFinanceInboxCommand(finance("list"), {}), isError("USAGE"));
  assert.throws(
    () => parseFinanceInboxCommand(finance("list"), { ...listFlags, "to-date": "2026-02-01" }),
    isError("USAGE")
  );
  assert.throws(
    () => parseFinanceInboxCommand(finance("get", "shared-id"), listFlags),
    isError("USAGE")
  );
  assert.throws(
    () => parseFinanceInboxCommand(finance("get", "unknown:shared-id"), { workspace: "a" }),
    isError("USAGE")
  );
  const value = { workspace: "a", yes: true };
  assert.throws(() => parseFinanceInboxCommand(finance("list"), value), isError("USAGE"));
});

test("passes filters and the opaque cursor through and emits the safe mixed summary", async () => {
  const command = parseFinanceInboxCommand(finance("list"), listFlags);
  const output = await runFinanceInboxCommand(command, async (path) => {
    const url = new URL(path, "https://example.test/");
    assert.equal(url.pathname, "/finance-inbox");
    assert.equal(url.searchParams.get("source"), "VENDOR_BILL");
    assert.equal(url.searchParams.get("action"), "RECORD_PAYMENT");
    assert.equal(url.searchParams.get("fromDate"), "2026-03-01");
    assert.equal(url.searchParams.get("toDate"), "2026-03-31");
    assert.equal(url.searchParams.get("cursor"), "opaque+a/b");
    return {
      items: [{ ...item, bankAccount: "PRIVATE", evidenceUrl: "https://private.example" }],
      sources,
      nextCursor: "opaque-next",
    };
  });
  assert.match(output.display, /claim: failed/);
  assert.match(output.display, /6000/);
  assert.match(output.display, /opaque-next/);
  assert.ok(JSON.stringify(output.data).includes("vendor-bill:shared-id"));
  assert.ok(JSON.stringify(output.data).includes('"amountScale":0'));
  assert.doesNotMatch(JSON.stringify(output), /bankAccount|evidenceUrl|private\.example/);
});

test("uses source-qualified exact lookup and distinguishes inaccessible, failed and absent records", async () => {
  const command = parseFinanceInboxCommand(finance("get", "vendor-bill:shared-id"), {
    workspace: "warehouse",
  });
  const result = await runFinanceInboxCommand(command, async (path) => {
    const url = new URL(path, "https://example.test/");
    assert.equal(url.searchParams.get("source"), "VENDOR_BILL");
    assert.equal(url.searchParams.get("recordId"), "shared-id");
    return {
      items: [{ ...item, source: "EXPENSE", revision: "other-revision" }, item],
      sources,
      nextCursor: null,
    };
  });
  assert.ok(JSON.stringify(result).includes(item.revision!));
  assert.doesNotMatch(JSON.stringify(result), /other-revision/);
  await assert.rejects(
    () => runFinanceInboxCommand(command, async () => ({ items: [], sources, nextCursor: null })),
    isError("NOT_FOUND")
  );
  await assert.rejects(
    () =>
      runFinanceInboxCommand(command, async () => ({
        items: [],
        sources: { ...sources, VENDOR_BILL: "UNAVAILABLE" },
        nextCursor: null,
      })),
    isError("ACCESS_DENIED")
  );
  await assert.rejects(
    () =>
      runFinanceInboxCommand(command, async () => ({
        items: [],
        sources: { ...sources, VENDOR_BILL: "FAILED" },
        nextCursor: null,
      })),
    isError("UPSTREAM_UNAVAILABLE")
  );
});

test("distinguishes an empty page from partial errors and rejects records without server revisions", async () => {
  const command = parseFinanceInboxCommand(finance("list"), { workspace: "warehouse" });
  const empty = await runFinanceInboxCommand(command, async () => ({
    items: [],
    sources: { ...sources, CLAIM: "UNAVAILABLE" },
    nextCursor: "scan-next",
  }));
  assert.match(empty.display, /No matching records on this page/);
  assert.match(empty.display, /scan-next/);
  await assert.rejects(
    () =>
      runFinanceInboxCommand(command, async () => ({
        items: [{ ...item, revision: undefined }],
        sources,
        nextCursor: null,
      })),
    isError("UNSUPPORTED_SERVER")
  );
});

test("maps HTTP failures to actionable inbox errors", async () => {
  const list = parseFinanceInboxCommand(finance("list"), listFlags);
  const get = parseFinanceInboxCommand(finance("get", "vendor-bill:shared-id"), {
    workspace: "warehouse",
  });
  for (const [command, status, code] of [
    [list, 404, "UNSUPPORTED_SERVER"],
    [get, 400, "UNSUPPORTED_SERVER"],
    [list, 400, "INVALID_CURSOR"],
    ...[null, 502, 503, 504].map((status) => [list, status, "UPSTREAM_UNAVAILABLE"] as const),
  ] as const) {
    await assert.rejects(
      () =>
        runFinanceInboxCommand(command, async () => {
          throw new HttpError("Synthetic HTTP error", status);
        }),
      isError(code)
    );
  }
});

test("explains unavailable sources and falls back when a label is blank", async () => {
  const workspace = "warehouse";
  const receiptList = parseFinanceInboxCommand(finance("list"), {
    workspace,
    source: "receipt-draft",
  });
  const partial = await runFinanceInboxCommand(receiptList, async () => ({
    items: [],
    sources,
    nextCursor: null,
  }));
  assert.equal(partial.data.partial, true);
  assert.match(partial.display, /No records returned from the available sources/);
  const unavailable = await runFinanceInboxCommand(receiptList, async () => ({
    items: [],
    sources: { ...sources, CLAIM: "AVAILABLE" },
    nextCursor: null,
  }));
  assert.match(unavailable.display, /The selected source is unavailable/);

  const bills = parseFinanceInboxCommand(finance("list"), { workspace });
  const fallback = await runFinanceInboxCommand(bills, async () => ({
    items: [{ ...item, label: "  \u001b[0m  " }],
    sources,
    nextCursor: null,
  }));
  assert.equal(fallback.data.items?.[0]?.label, null);
  assert.match(fallback.display, /Synthetic supplier/);
});
