import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { HttpError, type RequestOptions } from "@corely/api-client";
import {
  parseFinanceDocumentCommand,
  runFinanceDocumentCommand,
} from "./finance-document-commands";

const workspace = "synthetic";
const revision = "a".repeat(64);
const source = "RECEIPT_DRAFT:receipt-1";
const preview = {
  source: "RECEIPT_DRAFT",
  id: "receipt-1",
  revision,
  payer: null,
  state: "UNCLASSIFIED",
  target: null,
  evidence: { filename: "private-name.pdf", mediaType: "application/pdf", sizeBytes: 120 },
  suggested: {
    merchant: "Synthetic Rail",
    expenseDate: "2026-03-20",
    amountCents: 7400,
    currency: "EUR",
    category: "travel",
    supplierPartyId: null,
  },
  availableRoutes: ["PERSONAL_PAID", "UNKNOWN"],
  missingFields: [],
};

type Options = Omit<RequestOptions, "url">;

test("requires explicit workspace, source, revision and confirmation before mutations", () => {
  assert.throws(
    () => parseFinanceDocumentCommand(["finance", "documents", "preview", source], {}),
    /workspace/
  );
  assert.throws(
    () =>
      parseFinanceDocumentCommand(["finance", "documents", "preview", "receipt-1"], { workspace }),
    /RECEIPT_DRAFT/
  );
  assert.throws(
    () =>
      parseFinanceDocumentCommand(["finance", "documents", "route", source], {
        workspace,
        revision,
        data: "{}",
      }),
    /--yes/
  );
  assert.throws(
    () =>
      parseFinanceDocumentCommand(["finance", "documents", "submit", source], {
        workspace,
        revision: "old",
        yes: true,
      }),
    /revision/
  );
  assert.throws(
    () =>
      parseFinanceDocumentCommand(["purchasing", "bills", "upload", "invoice.pdf"], {
        workspace,
        "upload-key": "",
      }),
    /64-character supplier upload key/
  );
});

test("uploads the supplier original once and recovers the draft by key", async (t) => {
  const file = join(tmpdir(), randomUUID() + ".xml");
  const xml = "<Invoice><ID>SYN-12</ID></Invoice>";
  const key = createHash("sha256").update(xml).digest("hex");
  await writeFile(file, xml);
  t.after(() => unlink(file));
  const diagnostics = t.mock.method(process.stderr, "write", () => true);
  let failure: HttpError | null = null;
  const api = t.mock.fn(async (_path: string, _options?: Options) => {
    if (failure) throw failure;
    return { id: "bill-1" };
  });
  const upload = parseFinanceDocumentCommand(["purchasing", "bills", "upload", file], {
    workspace,
  });
  assert.deepEqual(await runFinanceDocumentCommand(upload, { workspace }, api), {
    source: "VENDOR_BILL:bill-1",
  });
  assert.equal(api.mock.callCount(), 1);
  const [path, request] = api.mock.calls[0].arguments;
  assert.equal(path, "purchasing/vendor-bills/cli-upload");
  assert.equal(request?.method, "POST");
  assert.equal(request.idempotencyKey, key);
  assert.deepEqual(request.retry, { maxAttempts: 1 });
  assert.ok(request.body instanceof FormData);
  assert.match(String(diagnostics.mock.calls[0].arguments[0]), new RegExp(key));

  const recover = parseFinanceDocumentCommand(["purchasing", "bills", "recover", key], {
    workspace,
  });
  assert.deepEqual(await runFinanceDocumentCommand(recover, { workspace }, api), {
    source: "VENDOR_BILL:bill-1",
  });
  assert.deepEqual(api.mock.calls[1].arguments, [path + "/" + key]);
  await assert.rejects(
    runFinanceDocumentCommand(upload, { workspace, "upload-key": "b".repeat(64) }, api),
    /does not match/
  );
  assert.equal(api.mock.callCount(), 2);
  for (const status of [null, 500]) {
    failure = new HttpError("synthetic response failure", status);
    await assert.rejects(
      runFinanceDocumentCommand(upload, { workspace, "upload-key": key }, api),
      /bills recover/
    );
  }
  assert.equal(api.mock.callCount(), 4);
});

test("enforces the supplier CLI multipart file limit before requesting upload", async (t) => {
  const file = join(tmpdir(), randomUUID() + ".pdf");
  t.after(() => unlink(file));
  const api = t.mock.fn(async () => ({ id: "bill-1" }));
  t.mock.method(process.stderr, "write", () => true);
  const command = parseFinanceDocumentCommand(["purchasing", "bills", "upload", file], {
    workspace,
  });
  const maxBytes = 3 * 1024 * 1024;
  await writeFile(file, Buffer.alloc(maxBytes + 1));
  await assert.rejects(runFinanceDocumentCommand(command, { workspace }, api), /up to 3 MiB/);
  assert.equal(api.mock.callCount(), 0);

  await writeFile(file, Buffer.alloc(maxBytes));
  assert.deepEqual(await runFinanceDocumentCommand(command, { workspace }, api), {
    source: "VENDOR_BILL:bill-1",
  });
  assert.equal(api.mock.callCount(), 1);
});

test("blocks stale writes and requests one attempt for explicit decisions and submission", async (t) => {
  const target = { kind: "CLAIM", id: "claim-1" };
  const path = "finance-inbox/documents/cli/RECEIPT_DRAFT/receipt-1";
  const api = t.mock.fn(async (path: string, request?: Options) => {
    if (request?.method !== "POST") return preview;
    return {
      state: path.endsWith("/submit") ? "SUBMITTED" : "ROUTED",
      target,
      payer: "PERSONAL_PAID",
    };
  });
  const mutation = { workspace, revision, yes: true, "idempotency-key": "test-key" };
  const details = { businessPurpose: "Synthetic client trip" };
  const data = JSON.stringify({ payer: "PERSONAL_PAID", details });
  const route = parseFinanceDocumentCommand(["finance", "documents", "route", source], {
    ...mutation,
    data,
  });
  const stale = t.mock.fn(async () => ({ ...preview, revision: "b".repeat(64) }));
  await assert.rejects(runFinanceDocumentCommand(route, { ...mutation, data }, stale), /changed/);
  assert.equal(stale.mock.callCount(), 1);
  assert.deepEqual(await runFinanceDocumentCommand(route, { ...mutation, data }, api), {
    state: "ROUTED",
    target,
    payer: "PERSONAL_PAID",
  });
  const request = {
    method: "POST",
    idempotencyKey: "test-key",
    retry: { maxAttempts: 1 },
  };
  assert.deepEqual(api.mock.calls[1].arguments, [
    path + "/routing",
    {
      ...request,
      body: {
        revision,
        idempotencyKey: "test-key",
        payer: "PERSONAL_PAID",
        fields: preview.suggested,
        details,
      },
    },
  ]);
  const submit = parseFinanceDocumentCommand(["finance", "documents", "submit", source], mutation);
  assert.deepEqual(await runFinanceDocumentCommand(submit, mutation, api), {
    state: "SUBMITTED",
    target,
    payer: "PERSONAL_PAID",
  });
  assert.deepEqual(api.mock.calls[3].arguments, [
    path + "/submit",
    { ...request, body: { revision, idempotencyKey: "test-key" } },
  ]);
  const replay = t.mock.fn(async (_path: string, options?: Options) =>
    options?.method === "POST"
      ? { state: "SUBMITTED", target, payer: "PERSONAL_PAID" }
      : { ...preview, revision: "b".repeat(64), state: "CORRECTION_REQUIRED" }
  );
  assert.deepEqual(await runFinanceDocumentCommand(submit, mutation, replay), {
    state: "SUBMITTED",
    target,
    payer: "PERSONAL_PAID",
  });
  assert.deepEqual(replay.mock.calls[1].arguments[1]?.body, {
    revision,
    idempotencyKey: "test-key",
  });
});

test("gives safe recovery guidance after an unconfirmed write without attempting it again", async (t) => {
  const options = { workspace, revision, yes: true, "idempotency-key": "test-key" };
  const submit = parseFinanceDocumentCommand(["finance", "documents", "submit", source], options);
  const api = t.mock.fn(async (_path: string, request?: Options) => {
    if (request?.method !== "POST") return preview;
    return { state: "incompatible-response" };
  });
  await assert.rejects(
    runFinanceDocumentCommand(submit, options, api),
    /Retry with the original revision and idempotency key.*check the owning record/
  );
  assert.equal(api.mock.callCount(), 2);
  assert.equal(api.mock.calls[1].arguments[1]?.method, "POST");
});

test("prints preview evidence without the filename or original URL", async () => {
  const command = parseFinanceDocumentCommand(["finance", "documents", "preview", source], {
    workspace,
  });
  const result = await runFinanceDocumentCommand(command, { workspace }, async () => preview);
  assert.deepEqual("evidence" in result && result.evidence, {
    mediaType: "application/pdf",
    sizeBytes: 120,
  });
});
