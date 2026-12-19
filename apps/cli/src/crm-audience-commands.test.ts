import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { HttpError } from "@corely/api-client";
import { crmContactFilterToQuery } from "@corely/contracts";
import {
  crmAudienceOnlyFlags,
  isCrmAudienceCommand,
  parseCrmAudienceCommand,
  runCrmAudienceCommand,
} from "./crm-audience-commands";
import { crmRoutes } from "./crm-commands";

const workspace = "test-workspace";
const now = "2026-12-19T10:00:00.000Z";
type Call = { path: string; options: Record<string, unknown> | undefined };

function recorder(respond: (path: string) => unknown) {
  const calls: Call[] = [];
  return {
    calls,
    api: async (path: string, options?: Record<string, unknown>) => {
      calls.push({ path, options });
      return respond(path);
    },
  };
}

function quiet(t: { mock: { method: typeof test.mock.method } }) {
  let stderr = "";
  t.mock.method(process.stderr, "write", (text: string) => {
    stderr += text;
    return true;
  });
  return () => stderr;
}

const counts = {
  recipients: 0,
  pending: 0,
  sent: 0,
  delivered: 0,
  failed: 0,
  bounced: 0,
  complained: 0,
  unsubscribed: 0,
  skippedSuppressed: 0,
  skippedNotPermitted: 0,
  skippedNoEmail: 0,
  canceled: 0,
};
const batch = {
  id: "batch-1",
  mailboxId: "mailbox-1",
  segmentId: "segment-1",
  segmentName: "Customers",
  subject: "Hello",
  text: "Hi {{firstName}}",
  html: null,
  status: "DRAFT",
  ratePerMinute: 30,
  counts,
  createdByUserId: "user-1",
  approvedByUserId: null,
  approvedAt: null,
  completedAt: null,
  createdAt: now,
  updatedAt: now,
};
const audience = { total: 10, emailable: 6, noEmail: 1, notPermitted: 2, suppressed: 1 };
const preview = { batch, audience, audienceFingerprint: "a".repeat(64), sample: null };
const sentBatch = {
  ...batch,
  status: "APPROVED",
  approvedByUserId: "user-1",
  approvedAt: now,
  counts: {
    ...counts,
    recipients: 10,
    pending: 6,
    skippedSuppressed: 1,
    skippedNotPermitted: 2,
    skippedNoEmail: 1,
  },
};
const permission = {
  partyId: "party-1",
  basis: "OPT_IN",
  source: "Webinar form",
  grantedAt: "2026-12-01",
  reason: "Signed up at the webinar",
  recordedAt: now,
  recordedByUserId: "user-1",
};

test("claims only the new audience resources, none of the generic CRM routes", () => {
  for (const resource of ["contacts", "segments", "suppressions", "batches"]) {
    assert.ok(isCrmAudienceCommand(["crm", resource, "list"]));
    assert.equal(Object.hasOwn(crmRoutes, resource), false);
  }
  assert.equal(isCrmAudienceCommand(["crm", "identities", "list"]), false);
  assert.equal(isCrmAudienceCommand(["crm", "imports", "list"]), false);
  for (const flag of ["name", "yes", "idempotency-key"]) {
    assert.equal(crmAudienceOnlyFlags.includes(flag as never), false);
  }
});

test("builds the contact list query with the shared Backoffice filter builder", async () => {
  const options = {
    workspace,
    kind: "organization",
    q: "Acme",
    tag: ["vip", "newsletter"],
    match: "all",
    field: ["plan=pro", "region=EU=West"],
    permission: ["opt_in", "EXISTING_CUSTOMER,NONE"],
    cursor: "c-2",
    "page-size": "50",
  };
  const command = parseCrmAudienceCommand(["crm", "contacts", "list"], options);
  const expected = crmContactFilterToQuery(
    {
      kind: "ORGANIZATION",
      q: "Acme",
      tags: ["vip", "newsletter"],
      tagMatch: "all",
      fields: [
        { key: "plan", value: "pro" },
        { key: "region", value: "EU=West" },
      ],
      permission: ["OPT_IN", "EXISTING_CUSTOMER", "NONE"],
    },
    new URLSearchParams()
  );
  expected.set("cursor", "c-2");
  expected.set("pageSize", "50");
  const { calls, api } = recorder(() => ({ items: [], nextCursor: null }));
  const result = await runCrmAudienceCommand(command, options, api);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, `crm/identities?${expected.toString()}`);
  assert.equal(calls[0].options, undefined);
  assert.deepEqual(result.data, { items: [], nextCursor: null, total: undefined });
  assert.equal(result.display, undefined);
});

test("--count asks for the total only and prints just the number", async () => {
  const options = { workspace, tag: ["vip"], count: true };
  const command = parseCrmAudienceCommand(["crm", "contacts", "list"], options);
  const { calls, api } = recorder(() => ({ items: [], nextCursor: "next", total: 42 }));
  const result = await runCrmAudienceCommand(command, options, api);
  const query = new URL(`https://corely.test/${calls[0].path}`).searchParams;
  assert.equal(query.get("count"), "true");
  assert.equal(query.get("pageSize"), "1");
  assert.equal(query.get("kind"), "INDIVIDUAL");
  assert.deepEqual(query.getAll("tag"), ["vip"]);
  assert.deepEqual(result, { data: { total: 42 }, display: "42" });
});

test("rejects malformed filters and flags that belong to other commands", () => {
  const cases: [string[], Record<string, unknown>, RegExp][] = [
    [["crm", "contacts", "list"], { field: ["plan"] }, /--field must look like key=value/],
    [["crm", "contacts", "list"], { field: ["=pro"] }, /--field must look like key=value/],
    [["crm", "contacts", "list"], { field: ["9plan=pro"] }, /--field must look like key=value/],
    [["crm", "contacts", "list"], { permission: ["MAYBE"] }, /Unknown --permission "MAYBE"/],
    [["crm", "contacts", "list"], { kind: "TEAM" }, /--kind must be INDIVIDUAL or ORGANIZATION/],
    [["crm", "contacts", "list"], { match: "some" }, /--match must be any or all/],
    [["crm", "contacts", "list"], { "page-size": "500" }, /--page-size must be an integer/],
    [["crm", "contacts", "list"], { data: "{}" }, /--data is unavailable for crm contacts list/],
    [["crm", "contacts", "list"], { yes: true }, /--yes is unavailable/],
    [["crm", "segments", "create"], { name: "VIP", count: true }, /--count is unavailable/],
    [["crm", "segments", "create"], {}, /needs --name/],
    [["crm", "segments", "show"], {}, /takes <id>/],
    [["crm", "segments", "show", "../x"], {}, /<id> must be a record identifier/],
    [["crm", "suppressions", "list"], { reason: "BORED" }, /--reason must be UNSUBSCRIBED/],
    [["crm", "batches", "archive", "b-1"], {}, /Unknown CRM command/],
    [["crm", "contacts", "permission"], {}, /Unknown CRM command/],
    [
      ["crm", "batches", "create"],
      { mailbox: "m-1", segment: "s-1", subject: "Hi" },
      /needs --text or --html/,
    ],
    [
      ["crm", "batches", "create"],
      { mailbox: "m-1", segment: "s-1", subject: "Hi", text: "x", rate: "500" },
      /--rate must be an integer from 1 to 120/,
    ],
    [["crm", "batches", "send", "b-1"], { "idempotency-key": "bad key!", yes: true }, /1-128/],
  ];
  for (const [positionals, options, message] of cases) {
    assert.throws(
      () => parseCrmAudienceCommand(positionals, { workspace, ...options }),
      (error: Error & { code?: string }) => error.code === "USAGE" && message.test(error.message),
      `${positionals.join(" ")} ${JSON.stringify(options)}`
    );
  }
  assert.throws(
    () => parseCrmAudienceCommand(["crm", "segments", "list"], {}),
    /Select the target explicitly with --workspace/
  );
});

test("permission set requires basis, source and reason, and validates the basis", () => {
  const positionals = ["crm", "contacts", "permission", "set", "party-1"];
  const complete = { workspace, basis: "OPT_IN", source: "Webinar form", reason: "Signed up" };
  assert.throws(
    () => parseCrmAudienceCommand(positionals, { ...complete, basis: undefined }),
    /needs --basis OPT_IN, EXISTING_CUSTOMER or NONE/
  );
  assert.throws(
    () => parseCrmAudienceCommand(positionals, { ...complete, basis: "MAYBE" }),
    /--basis must be OPT_IN, EXISTING_CUSTOMER or NONE/
  );
  assert.throws(
    () => parseCrmAudienceCommand(positionals, { ...complete, source: " " }),
    /needs --source/
  );
  assert.throws(
    () => parseCrmAudienceCommand(positionals, { ...complete, reason: undefined }),
    /needs --reason/
  );
  assert.deepEqual(parseCrmAudienceCommand(positionals, complete), {
    name: "contacts permission set",
    arg: "party-1",
  });
});

test("permission set reuses a supplied idempotency key and reports schema problems by flag", async (t) => {
  const stderr = quiet(t);
  const positionals = ["crm", "contacts", "permission", "set", "party-1"];
  const options = {
    workspace,
    basis: "opt_in",
    source: "Webinar form",
    reason: "Signed up at the webinar",
    "granted-at": "2026-12-01",
    "idempotency-key": "perm-key-1",
  };
  const { calls, api } = recorder(() => permission);
  const command = parseCrmAudienceCommand(positionals, options);
  const first = await runCrmAudienceCommand(command, options, api);
  await runCrmAudienceCommand(command, options, api);
  assert.deepEqual(first.data, { permission });
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.path, "crm/identities/party-1/email-permission");
    assert.equal(call.options?.method, "PUT");
    assert.equal(call.options?.idempotencyKey, "perm-key-1");
    assert.deepEqual(call.options?.body, {
      basis: "OPT_IN",
      source: "Webinar form",
      grantedAt: "2026-12-01",
      reason: "Signed up at the webinar",
      idempotencyKey: "perm-key-1",
    });
  }
  assert.equal(stderr(), "");

  const short = { ...options, reason: "ok" };
  await assert.rejects(
    runCrmAudienceCommand(parseCrmAudienceCommand(positionals, short), short, api),
    /--reason: /
  );
  assert.equal(calls.length, 2);
});

test("prints a generated key before a write and names it when the outcome is unknown", async (t) => {
  const stderr = quiet(t);
  const options = { workspace, note: "Asked by phone" };
  const command = parseCrmAudienceCommand(
    ["crm", "suppressions", "add", "buyer@example.test"],
    options
  );
  let keyAtSubmission = "";
  let sentKey: unknown;
  await assert.rejects(
    runCrmAudienceCommand(command, options, async (_path, request) => {
      sentKey = request?.idempotencyKey;
      keyAtSubmission = stderr();
      throw new HttpError("Bad Gateway", 502);
    }),
    (error: Error & { code?: string }) =>
      error.code === "OUTCOME_UNKNOWN" &&
      error.message.includes(`--idempotency-key ${String(sentKey)}`)
  );
  assert.equal(typeof sentKey, "string");
  assert.equal(keyAtSubmission, `Retry key: --idempotency-key ${String(sentKey)}\n`);
});

test("segments create sends the parsed filter with its idempotency key", async () => {
  const options = {
    workspace,
    name: "VIP customers",
    tag: ["vip"],
    permission: ["OPT_IN"],
    "idempotency-key": "seg-1",
  };
  const command = parseCrmAudienceCommand(["crm", "segments", "create"], options);
  const segment = {
    id: "segment-1",
    name: "VIP customers",
    description: null,
    filter: {
      kind: "INDIVIDUAL",
      tags: ["vip"],
      tagMatch: "any",
      fields: [],
      permission: ["OPT_IN"],
      includeArchived: false,
    },
    count: 3,
    createdAt: now,
    updatedAt: now,
  };
  const { calls, api } = recorder(() => segment);
  const result = await runCrmAudienceCommand(command, options, api);
  assert.deepEqual(result.data, { segment });
  assert.equal(calls[0].path, "crm/segments");
  assert.deepEqual(calls[0].options, {
    method: "POST",
    idempotencyKey: "seg-1",
    body: { name: "VIP customers", filter: segment.filter, idempotencyKey: "seg-1" },
  });
});

test("batches send refuses without --yes before contacting Corely", () => {
  assert.throws(
    () => parseCrmAudienceCommand(["crm", "batches", "send", "batch-1"], { workspace }),
    (error: Error & { code?: string }) => error.code === "USAGE" && /pass --yes/.test(error.message)
  );
});

test("batches send refuses approval without a reviewed fingerprint", () => {
  assert.throws(
    () => parseCrmAudienceCommand(["crm", "batches", "send", "batch-1"], { workspace, yes: true }),
    (error: Error & { code?: string }) =>
      error.code === "USAGE" && /--audience-fingerprint/.test(error.message)
  );
});

test("batches send uses the fingerprint the operator reviewed and reports skipped contacts", async (t) => {
  const stderr = quiet(t);
  const reviewed = "b".repeat(64);
  const options = { workspace, yes: true, "audience-fingerprint": reviewed };
  const command = parseCrmAudienceCommand(["crm", "batches", "send", "batch-1"], options);
  const { calls, api } = recorder((path) => (path.endsWith("/preview") ? preview : sentBatch));
  const result = await runCrmAudienceCommand(command, options, api);

  assert.deepEqual(
    calls.map(({ path }) => path),
    ["crm/mail-batches/batch-1/preview", "crm/mail-batches/batch-1/send"]
  );
  assert.deepEqual(calls[0].options, { method: "POST", body: {}, retry: { maxAttempts: 1 } });
  const key = calls[1].options?.idempotencyKey;
  assert.equal(typeof key, "string");
  assert.deepEqual(calls[1].options, {
    method: "POST",
    idempotencyKey: key,
    body: { approved: true, audienceFingerprint: reviewed, idempotencyKey: key },
  });
  assert.equal(stderr(), `Retry key: --idempotency-key ${String(key)}\n`);
  assert.deepEqual(result.data.skipped, { suppressed: 1, notPermitted: 2, noEmail: 1 });
  assert.equal(result.data.queued, 6);
  assert.match(result.display ?? "", /Queued to send: 6/);
  assert.match(result.display ?? "", /Skipped: 1 suppressed, 2 not permitted, 1 without email/);
});

test("batches send stops when the batch is no longer a draft unless retrying with a key", async () => {
  const options = { workspace, yes: true, "audience-fingerprint": preview.audienceFingerprint };
  const approved = { ...preview, batch: sentBatch };
  const first = recorder((path) => (path.endsWith("/preview") ? approved : sentBatch));
  await assert.rejects(
    runCrmAudienceCommand(
      parseCrmAudienceCommand(["crm", "batches", "send", "batch-1"], options),
      options,
      first.api
    ),
    (error: Error & { code?: string }) => error.code === "BATCH_NOT_DRAFT"
  );
  assert.equal(first.calls.length, 1);

  const retry = { ...options, "idempotency-key": "send-1" };
  const second = recorder((path) => (path.endsWith("/preview") ? approved : sentBatch));
  await runCrmAudienceCommand(
    parseCrmAudienceCommand(["crm", "batches", "send", "batch-1"], retry),
    retry,
    second.api
  );
  assert.equal(second.calls[1].options?.idempotencyKey, "send-1");
});

test("batches create reads the message from a file and never retries preview", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "corely-crm-batch-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "message.txt");
  await writeFile(file, "Hi {{firstName}}");
  const options = {
    workspace,
    mailbox: "mailbox-1",
    segment: "segment-1",
    subject: "Hello",
    text: `@${file}`,
    rate: "20",
    "idempotency-key": "batch-key",
  };
  const command = parseCrmAudienceCommand(["crm", "batches", "create"], options);
  const created = recorder(() => batch);
  await runCrmAudienceCommand(command, options, created.api);
  assert.deepEqual(created.calls[0].options, {
    method: "POST",
    idempotencyKey: "batch-key",
    body: {
      mailboxId: "mailbox-1",
      segmentId: "segment-1",
      subject: "Hello",
      text: "Hi {{firstName}}",
      ratePerMinute: 20,
      idempotencyKey: "batch-key",
    },
  });

  const previewOptions = { workspace, contact: "party-1" };
  const previewed = recorder(() => preview);
  const result = await runCrmAudienceCommand(
    parseCrmAudienceCommand(["crm", "batches", "preview", "batch-1"], previewOptions),
    previewOptions,
    previewed.api
  );
  assert.deepEqual(result.data, { preview });
  assert.deepEqual(previewed.calls[0].options, {
    method: "POST",
    body: { partyId: "party-1" },
    retry: { maxAttempts: 1 },
  });
});

test("rejects responses that do not match the contract", async () => {
  const options = { workspace };
  const command = parseCrmAudienceCommand(["crm", "batches", "status", "batch-1"], options);
  await assert.rejects(
    runCrmAudienceCommand(command, options, async () => ({ id: "batch-1" })),
    (error: Error & { code?: string }) => error.code === "UNEXPECTED_RESPONSE"
  );
});
