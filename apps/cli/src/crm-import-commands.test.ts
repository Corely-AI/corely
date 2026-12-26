import assert from "node:assert/strict";
import { mkdtemp, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CrmImportMappingSchema } from "@corely/contracts";
import { parseCrmImportCommand, runCrmImportCommand } from "./crm-import-commands";
import { CliError } from "./errors";

const workspace = "test-workspace";
const id = "crm-import-" + "a".repeat(32);
const now = "2026-01-01T00:00:00.000Z";
const mapping = CrmImportMappingSchema.parse({
  fields: { displayName: 0, email: 1 },
  match: "EMAIL",
  duplicates: "SKIP",
});
const job = {
  id,
  destination: "PEOPLE",
  fileName: "people.csv",
  headers: ["displayName", "email"],
  delimiter: ",",
  status: "READY",
  version: 1,
  mapping,
  counts: { total: 1, processed: 1, created: 1, updated: 0, skipped: 0, errors: 0 },
  previewToken: "a".repeat(64),
  error: null,
  createdAt: now,
  updatedAt: now,
  expiresAt: now,
  hasErrorReport: false,
};

test("reports the generated upload retry key to stderr before an upload can fail", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "corely-crm-cli-"));
  const file = join(directory, "people.csv");
  await writeFile(file, "displayName,email\nBuyer,buyer@example.test\n");
  t.after(async () => {
    await unlink(file);
    await rmdir(directory);
  });

  const command = parseCrmImportCommand(["crm", "imports", "upload", file], { workspace });
  let stderr = "";
  const diagnostic = t.mock.method(process.stderr, "write", (text: string) => {
    stderr += text;
    return true;
  });
  let requestKey: string | undefined;
  let recoveryTextAtSubmission = "";
  try {
    await assert.rejects(
      runCrmImportCommand(command, { workspace }, async (_path, request) => {
        requestKey = request?.idempotencyKey;
        recoveryTextAtSubmission = stderr;
        throw new Error("Source storage unavailable.");
      }),
      /Source storage unavailable/
    );
    assert.ok(requestKey);
    assert.ok(recoveryTextAtSubmission.includes(`--upload-key ${requestKey}`));
  } finally {
    diagnostic.mock.restore();
  }
});

test("rejects an upload key that cannot travel as an HTTP header", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "corely-crm-cli-"));
  const file = join(directory, "people.csv");
  await writeFile(file, "displayName,email\nBuyer,buyer@example.test\n");
  t.after(async () => {
    await unlink(file);
    await rmdir(directory);
  });
  const upload = (key: string, api: Parameters<typeof runCrmImportCommand>[2]) => {
    const options = { workspace, "upload-key": key };
    return runCrmImportCommand(
      parseCrmImportCommand(["crm", "imports", "upload", file], options),
      options,
      api
    );
  };

  for (const key of ["h\u00f3a-\u0111\u01a1n-1", "line\nbreak", "k".repeat(129)]) {
    await assert.rejects(
      upload(key, async () => assert.fail("The API must not be called.")),
      (error: unknown) =>
        error instanceof CliError &&
        error.code === "USAGE" &&
        /--upload-key of 1 to 128 characters/.test(error.message)
    );
  }

  // Keys an earlier CLI version accepted keep identifying the same import.
  for (const key of ["batch/1", "March import #2", "caf\u00e9"]) {
    let sent: string | undefined;
    await assert.rejects(
      upload(key, async (_path, request) => {
        sent = request?.idempotencyKey;
        throw new Error("Stop after the request.");
      }),
      /Stop after the request/
    );
    assert.equal(sent, key);
  }
});

test("reuses a READY preview for the same mapping after its response is lost", async () => {
  const command = parseCrmImportCommand(["crm", "imports", "preview", id], { workspace });
  const jobPath = `crm/imports/${id}`;
  const result = await runCrmImportCommand(command, { workspace }, async (path, request) => {
    assert.equal(request?.method, undefined);
    if (path === jobPath) {
      return job;
    }
    assert.equal(path, "crm/imports/metadata/PEOPLE");
    return { fields: ["displayName", "email"], customFields: [] };
  });
  assert.ok("status" in result);
  assert.equal(result.status, "READY");
  assert.equal(result.version, 1);
});
