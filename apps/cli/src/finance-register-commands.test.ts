import assert from "node:assert/strict";
import { mkdtemp, open, readFile, rm, stat, writeFile, type FileHandle } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  isFinanceRegisterCommand,
  parseFinanceRegisterCommand,
  runFinanceRegisterCommand,
} from "./finance-register-commands";

const workspace = { workspace: "workspace-a" };
const timestamp = "2026-03-20T14:00:00.000Z";
const expense = {
  source: "EXPENSE",
  id: "expense-1",
  label: "Synthetic receipt",
  counterparty: null,
  date: "2026-03-20",
  amountMinor: 6000,
  currency: "VND",
  amountScale: 0,
  nextAction: "RECORD_PAYMENT",
  responsibleRole: "FINANCE",
  overdue: true,
  reviewStatus: "APPROVED",
  paymentStatus: "OUTSTANDING",
  filingStatus: null,
  register: {
    reference: null,
    invoiceNumber: null,
    category: null,
    description: null,
    receivedAt: timestamp,
    invoiceDate: null,
    dueDate: null,
    outstandingMinor: 6000,
    paymentMethod: null,
    paymentDate: null,
    paymentReference: null,
    submittedBy: null,
    assignedReviewer: null,
    ownerStatus: "APPROVED",
    hasDocuments: true,
    hasPaymentHistory: false,
  },
};
const file = {
  id: "supporting-file",
  title: "support.pdf",
  contentType: "application/pdf",
  kind: "evidence",
  sizeBytes: 9,
  revision: 1,
  current: true,
  recordedAt: timestamp,
};

describe("native CLI finance register commands", () => {
  it("keeps document retrieval and routing subcommands distinct", () => {
    for (const action of ["list", "show", "download", "upload"]) {
      assert.equal(isFinanceRegisterCommand(["finance", "documents", action]), true);
    }
    for (const action of ["preview", "route", "submit"]) {
      assert.equal(isFinanceRegisterCommand(["finance", "documents", action]), false);
    }
  });

  it("uses Corely's scoped filters, currency scale and opaque pagination", async (t) => {
    const api = t.mock.fn(async (_path: string) => ({
      items: [expense],
      sources: {
        EXPENSE: "AVAILABLE",
        CLAIM: "UNAVAILABLE",
        RECEIPT_DRAFT: "AVAILABLE",
        VENDOR_BILL: "UNAVAILABLE",
      },
      nextCursor: "next-cursor",
      pageTotals: [{ currency: "VND", scale: 0, amountMinor: "6000", outstandingMinor: "6000" }],
    }));
    const command = parseFinanceRegisterCommand(["finance", "register", "list"], {
      ...workspace,
      source: "expense",
      status: "open",
      overdue: true,
      cursor: "opaque/+",
    });
    const result = await runFinanceRegisterCommand(command, api);
    const url = new URL(api.mock.calls[0].arguments[0], "https://example.invalid/");
    assert.equal(url.pathname, "/finance-inbox/register");
    assert.partialDeepStrictEqual(Object.fromEntries(url.searchParams), {
      source: "EXPENSE",
      status: "OPEN",
      overdueOnly: "true",
      cursor: "opaque/+",
    });
    assert.partialDeepStrictEqual(result, {
      nextCursor: "next-cursor",
      items: [{ amountScale: 0 }],
    });
  });

  it("distinguishes a missing register record from unavailable owner reads", async (t) => {
    const command = parseFinanceRegisterCommand(
      ["finance", "register", "get", "vendor-bill:missing"],
      workspace
    );
    for (const [status, code] of [
      ["FAILED", "UPSTREAM_UNAVAILABLE"],
      ["UNAVAILABLE", "ACCESS_DENIED"],
      ["AVAILABLE", "NOT_FOUND"],
    ]) {
      const api = t.mock.fn(async (_path: string) => ({
        items: [],
        sources: {
          EXPENSE: "AVAILABLE",
          CLAIM: "UNAVAILABLE",
          RECEIPT_DRAFT: "UNAVAILABLE",
          VENDOR_BILL: status,
        },
        nextCursor: null,
        pageTotals: [],
      }));
      await assert.rejects(runFinanceRegisterCommand(command, api), { code });
      assert.deepEqual(
        api.mock.calls.map(({ arguments: args }) => args),
        [["finance-inbox/register?source=VENDOR_BILL&recordId=missing"]]
      );
    }
  });

  it("requires explicit workspace and confirmation before taking an upload or export command", () => {
    const upload = ["finance", "documents", "upload", "expense:manual:expense-1", "support.pdf"];
    assert.throws(() => parseFinanceRegisterCommand(upload, {}), /--workspace/);
    assert.throws(() => parseFinanceRegisterCommand(upload, workspace), /--yes/);
    assert.throws(
      () =>
        parseFinanceRegisterCommand(["finance", "register", "export", "bill-1"], {
          ...workspace,
          output: "export.zip",
        }),
      /--yes/
    );
    assert.throws(
      () =>
        parseFinanceRegisterCommand(
          ["finance", "documents", "show", "supplier:../private"],
          workspace
        ),
      /source:id/
    );
  });

  it("retains the same upload key and owner reference through a confirmed retry", async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "corely-cli-support-"));
    try {
      const path = join(directory, "support.pdf");
      await writeFile(path, "%PDF-1.7\n");
      const command = parseFinanceRegisterCommand(
        ["finance", "documents", "upload", "expense:manual:expense-1", path],
        { ...workspace, yes: true, "upload-key": "repeat-upload" }
      );
      const api = t.mock.fn(async (_path: string, _request?: unknown) => file);
      assert.deepEqual(await runFinanceRegisterCommand(command, api), { file });
      assert.deepEqual(await runFinanceRegisterCommand(command, api), { file });
      assert.equal(api.mock.callCount(), 2);
      for (const {
        arguments: [route, request],
      } of api.mock.calls) {
        assert.equal(route, "finance/documents/expense/manual:expense-1/supporting-files");
        assert.partialDeepStrictEqual(request, {
          method: "POST",
          idempotencyKey: "repeat-upload",
          body: { idempotencyKey: "repeat-upload", confirmed: true, fileName: "support.pdf" },
          retry: { maxAttempts: 1 },
        });
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("uses a signed private URL without carrying CLI credentials and never overwrites output", async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "corely-cli-download-"));
    try {
      const output = join(directory, "expense.pdf");
      const command = parseFinanceRegisterCommand(
        ["finance", "documents", "download", "expense:manual:expense-1", "supporting-file"],
        { ...workspace, output }
      );
      const api = t.mock.fn(async () => ({
        url: "https://storage.example.invalid/private?token=short",
      }));
      const get = t.mock.fn(
        async (_url: URL | RequestInfo, _options?: RequestInit) => new Response("%PDF-1.7\n")
      );
      assert.deepEqual(await runFinanceRegisterCommand(command, api, get), {
        file: output,
        bytes: 9,
      });
      assert.ok(get.mock.calls[0].arguments[0] instanceof URL);
      assert.partialDeepStrictEqual(get.mock.calls[0].arguments[1], {
        credentials: "omit",
        redirect: "error",
      });
      assert.equal(get.mock.calls[0].arguments[1]?.headers, undefined);
      assert.equal(await readFile(output, "utf8"), "%PDF-1.7\n");
      await assert.rejects(runFinanceRegisterCommand(command, api, get), /new file/);
      assert.equal(api.mock.callCount(), 1);
      assert.equal(get.mock.callCount(), 1);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("removes a partial download and preserves a file created by a competing writer", async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "corely-cli-partial-download-"));
    try {
      const output = join(directory, "expense.pdf");
      const command = parseFinanceRegisterCommand(
        ["finance", "documents", "download", "expense:manual:expense-1", "supporting-file"],
        { ...workspace, output }
      );
      const api = async () => ({ url: "https://storage.example.invalid/private" });
      const probe = await open(join(directory, "probe"), "wx");
      await probe.close();
      const prototype = Object.getPrototypeOf(probe) as Pick<FileHandle, "writeFile">;
      const write = t.mock.method(prototype, "writeFile", async function (this: FileHandle) {
        await this.write("%PDF");
        throw new Error("Synthesized partial write");
      });
      await assert.rejects(
        runFinanceRegisterCommand(command, api, async () => new Response("%PDF-1.7\n")),
        { code: "USAGE" }
      );
      assert.equal(write.mock.callCount(), 1);
      await assert.rejects(stat(output), { code: "ENOENT" });
      write.mock.restore();

      await assert.rejects(
        runFinanceRegisterCommand(command, api, async () => {
          await writeFile(output, "competing file");
          return new Response("%PDF-1.7\n");
        }),
        { code: "USAGE" }
      );
      assert.equal(await readFile(output, "utf8"), "competing file");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
