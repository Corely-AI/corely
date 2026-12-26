import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { HttpError } from "@corely/api-client";
import { EXPENSE_RECEIPT_UPLOAD_MAX_BYTES } from "@corely/contracts";
import { CliError } from "./errors";
import { parseExpenseReceiptCommand, runExpenseReceiptCommand } from "./expense-receipt-commands";

const workspace = "test-workspace";
const draft = {
  id: "email-receipt-" + "a".repeat(64),
  filename: "parking.pdf",
  receivedAt: "2026-01-01T00:00:00.000Z",
  claimantUserId: "user-1",
  submittedExpenseId: null,
  merchant: null,
  expenseDate: null,
  amountCents: null,
  currency: null,
  category: null,
};

async function fixture(t: TestContext, name: string, contents: string | Buffer) {
  const directory = await mkdtemp(join(tmpdir(), "corely-receipt-cli-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, name);
  await writeFile(file, contents);
  return file;
}

function silenceStderr(t: TestContext) {
  let text = "";
  t.mock.method(process.stderr, "write", (chunk: string) => {
    text += chunk;
    return true;
  });
  return () => text;
}

const usage = (pattern: RegExp) => (error: unknown) =>
  error instanceof CliError && error.code === "USAGE" && pattern.test(error.message);

test("uploads a receipt as base64 with its type, a retry key and a longer timeout", async (t) => {
  const file = await fixture(t, "Parking.PDF", "%PDF-1.7\n");
  const stderr = silenceStderr(t);
  const command = parseExpenseReceiptCommand(["expenses", "receipts", "upload", file], {
    workspace,
  });
  let stderrAtSubmission = "";
  const result = await runExpenseReceiptCommand(command, { workspace }, async (path, request) => {
    stderrAtSubmission = stderr();
    assert.equal(path, "expense-receipts");
    assert.equal(request?.method, "POST");
    assert.ok(request?.signal instanceof AbortSignal);
    // The timeout covers one attempt, so the request must not be retried automatically.
    assert.deepEqual(request?.retry, { maxAttempts: 1 });
    const body = request?.body as Record<string, string>;
    assert.deepEqual(
      { ...body, idempotencyKey: undefined },
      {
        fileName: "Parking.PDF",
        contentType: "application/pdf",
        base64: Buffer.from("%PDF-1.7\n").toString("base64"),
        idempotencyKey: undefined,
      }
    );
    assert.equal(request?.idempotencyKey, body.idempotencyKey);
    assert.ok(stderrAtSubmission.includes(`--upload-key ${body.idempotencyKey}`));
    return draft;
  });
  assert.deepEqual(result, {
    id: draft.id,
    filename: "parking.pdf",
    receivedAt: draft.receivedAt,
    status: "DRAFT",
    merchant: null,
    expenseDate: null,
    amountCents: null,
    currency: null,
    category: null,
  });
});

test("reuses a supplied upload key without printing a new one", async (t) => {
  const file = await fixture(t, "scan.jpeg", Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
  const stderr = silenceStderr(t);
  const options = { workspace, "upload-key": "retry-key-1" };
  const command = parseExpenseReceiptCommand(["expenses", "receipts", "upload", file], options);
  await runExpenseReceiptCommand(command, options, async (_path, request) => {
    const body = request?.body as Record<string, string>;
    assert.equal(body.idempotencyKey, "retry-key-1");
    assert.equal(body.contentType, "image/jpeg");
    return draft;
  });
  assert.equal(stderr(), "");
});

test("names the retry key when Corely does not confirm an upload in time", async (t) => {
  const file = await fixture(t, "slow.pdf", "%PDF-1.7\n");
  silenceStderr(t);
  const options = { workspace, "upload-key": "retry-key-2" };
  const command = parseExpenseReceiptCommand(["expenses", "receipts", "upload", file], options);
  const unconfirmed = (error: unknown) =>
    error instanceof CliError &&
    error.code === "UPSTREAM_UNAVAILABLE" &&
    error.message.includes("--upload-key retry-key-2");

  for (const status of [null, 502, 503, 504]) {
    await assert.rejects(
      runExpenseReceiptCommand(command, options, async () => {
        throw new HttpError("The operation was aborted due to timeout", status);
      }),
      unconfirmed
    );
  }
  // An accepted response whose body cannot be read is unconfirmed too.
  for (const failure of [
    new DOMException("The operation was aborted due to timeout", "TimeoutError"),
    new TypeError("terminated"),
    new SyntaxError("Unexpected end of JSON input"),
  ]) {
    await assert.rejects(
      runExpenseReceiptCommand(command, options, async () => {
        throw failure;
      }),
      unconfirmed
    );
  }
  // Other failures keep their own error for the caller to report.
  const denied = new HttpError("Forbidden", 403);
  await assert.rejects(
    runExpenseReceiptCommand(command, options, async () => {
      throw denied;
    }),
    (error: unknown) => error === denied
  );
});

test("rejects upload keys that cannot travel as an HTTP header", () => {
  for (const key of ["h\u00f3a-\u0111\u01a1n-1", "two words", "line\nbreak", "", "k".repeat(129)]) {
    assert.throws(
      () =>
        parseExpenseReceiptCommand(["expenses", "receipts", "upload", "a.pdf"], {
          workspace,
          "upload-key": key,
        }),
      usage(/--upload-key of 1 to 128 letters/)
    );
  }
  for (const key of ["retry-key-1", "2026-12:batch_7.a", "k".repeat(128)]) {
    parseExpenseReceiptCommand(["expenses", "receipts", "upload", "a.pdf"], {
      workspace,
      "upload-key": key,
    });
  }
});

test("rejects unsupported, empty and oversized files before contacting Corely", async (t) => {
  const unreachable = async () => assert.fail("The API must not be called.");
  const run = (file: string) =>
    runExpenseReceiptCommand(
      parseExpenseReceiptCommand(["expenses", "receipts", "upload", file], { workspace }),
      { workspace },
      unreachable
    );
  await assert.rejects(run(await fixture(t, "notes.txt", "text")), usage(/PDF, JPEG or PNG/));
  await assert.rejects(run(await fixture(t, "empty.pdf", "")), usage(/nonempty receipt file/));
  await assert.rejects(
    run(await fixture(t, "large.png", Buffer.alloc(EXPENSE_RECEIPT_UPLOAD_MAX_BYTES + 1))),
    usage(/at most 2097152 bytes/)
  );
  await assert.rejects(run(join(tmpdir(), "corely-missing-receipt.pdf")), usage(/readable/));
});

test("lists inbox receipts with their state and forwards the cursor", async () => {
  const options = { workspace, cursor: "email-receipt-next page" };
  const command = parseExpenseReceiptCommand(["expenses", "receipts", "list"], options);
  const result = await runExpenseReceiptCommand(command, options, async (path, request) => {
    assert.equal(path, "expense-receipts?after=email-receipt-next%20page");
    assert.equal(request, undefined);
    return {
      items: [
        draft,
        { ...draft, id: "submitted", submittedExpenseId: "submitted", merchant: "Garage" },
        { ...draft, id: "shared", claimantUserId: null },
      ],
      nextCursor: "shared",
      canReview: true,
    };
  });
  assert.ok("items" in result);
  assert.deepEqual(
    result.items.map(({ id, status }) => [id, status]),
    [
      [draft.id, "DRAFT"],
      ["submitted", "SUBMITTED"],
      ["shared", "UNASSIGNED"],
    ]
  );
  assert.equal(result.nextCursor, "shared");
});

test("requires an explicit workspace and a known expenses command", () => {
  const parse = (positionals: string[], options: Record<string, string> = { workspace }) =>
    parseExpenseReceiptCommand(positionals, options);
  assert.throws(() => parse(["expenses", "receipts", "upload", "a.pdf"], {}), usage(/--workspace/));
  assert.throws(() => parse(["expenses", "receipts", "upload"]), usage(/Invalid arguments/));
  assert.throws(() => parse(["expenses", "receipts", "list", "extra"]), usage(/Invalid arguments/));
  assert.throws(() => parse(["expenses", "receipts", "delete", "id"]), usage(/Unknown expenses/));
  assert.throws(() => parse(["expenses", "list"]), usage(/Unknown expenses/));
  assert.throws(
    () => parse(["expenses", "receipts", "list"], { workspace, "upload-key": "key" }),
    usage(/--upload-key is unavailable/)
  );
  assert.throws(
    () => parse(["expenses", "receipts", "upload", "a.pdf"], { workspace, cursor: "next" }),
    usage(/--cursor is unavailable/)
  );
});
