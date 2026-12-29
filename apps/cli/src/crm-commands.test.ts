import { readCommandData } from "./command-data";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { HttpError, request } from "@corely/api-client";
import { crmHelp, crmRoutes, parseCrmCommand, runCrmCommand } from "./crm-commands";
import { crmApiProblem } from "./errors";

const workspace = "test-workspace";
type Call = { path: string; options: Record<string, unknown> | undefined };

function recorder(result: unknown = { ok: true }) {
  const calls: Call[] = [];
  return {
    calls,
    api: async (path: string, options?: Record<string, unknown>) => {
      calls.push({ path, options });
      return result;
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

test("maps a read action onto its CRM route with query parameters", async () => {
  const command = parseCrmCommand(["crm", "deals", "list"], {
    workspace,
    query: ["status=OPEN", "q=Acme Corp"],
  });
  const { calls, api } = recorder({ items: [] });
  const output = await runCrmCommand(
    command,
    { query: ["status=OPEN", "q=Acme Corp"] },
    "ws-1",
    api
  );
  assert.deepEqual(output, { result: { items: [] } });
  assert.equal(calls[0].path, "crm/deals?status=OPEN&q=Acme+Corp");
  assert.equal(calls[0].options, undefined);
});

test("reviews and delivers a saved mail draft by ID with explicit approval", async () => {
  const { calls, api } = recorder();
  const review = parseCrmCommand(["crm", "mailboxes", "review-draft", "mailbox", "draft"], {
    workspace,
  });
  await runCrmCommand(review, {}, "ws-1", api);
  assert.equal(calls[0].path, "crm/mailboxes/mailbox/drafts/draft/review");
  assert.equal(calls[0].options?.method, "POST");

  const args = ["crm", "mailboxes", "send-draft", "mailbox", "draft"];
  const data = '{"idempotencyKey":"draft:reviewed","expectedReceiptVersion":1}';
  assert.throws(() => parseCrmCommand(args, { workspace, data }), /--yes/);
  const send = parseCrmCommand(args, { workspace, yes: true, data });
  await runCrmCommand(send, { yes: true, data }, "ws-1", api);
  assert.equal(calls[1].path, "crm/mailboxes/mailbox/drafts/draft/send");
  assert.deepEqual(calls[1].options?.body, {
    approved: true,
    idempotencyKey: "draft:reviewed",
    expectedReceiptVersion: 1,
  });
});

test("fills record identifiers and the selected workspace into the path", async () => {
  const command = parseCrmCommand(["crm", "channel-templates", "update", "tpl-1"], {
    workspace,
    data: '{"name":"Welcome"}',
  });
  const { calls, api } = recorder();
  await runCrmCommand(command, { data: '{"name":"Welcome"}' }, "ws-1", api);
  assert.equal(calls[0].path, "crm/workspaces/ws-1/channel-templates/tpl-1");
  assert.equal(calls[0].options?.method, "PATCH");
  assert.deepEqual(calls[0].options?.body, { name: "Welcome" });
});

test("adds the retry key to bodies whose schema requires one, and reports a generated key first", async (t) => {
  const stderr = quiet(t);
  const command = parseCrmCommand(["crm", "favorites", "add"], {
    workspace,
    data: '{"target":{"kind":"deal","id":"d1"}}',
  });
  const { calls, api } = recorder();
  await runCrmCommand(command, { data: '{"target":{"kind":"deal","id":"d1"}}' }, "ws-1", api);
  const key = calls[0].options?.idempotencyKey as string;
  assert.match(key, /^[0-9a-f-]{36}$/);
  assert.deepEqual(calls[0].options?.body, {
    target: { kind: "deal", id: "d1" },
    idempotencyKey: key,
  });
  assert.match(stderr(), new RegExp(`--idempotency-key ${key}`));
});

test("uses a key from --data for the header too, so header-first routes deduplicate on it", async (t) => {
  const stderr = quiet(t);
  const data = '{"title":"Acme","idempotencyKey":"acme-1"}';
  const command = parseCrmCommand(["crm", "deals", "create"], { workspace, data });
  const { calls, api } = recorder();
  await runCrmCommand(command, { data }, "ws-1", api);
  assert.equal(calls[0].options?.idempotencyKey, "acme-1");
  assert.deepEqual(calls[0].options?.body, { title: "Acme", idempotencyKey: "acme-1" });
  assert.equal(stderr(), "");

  const favorites = parseCrmCommand(["crm", "favorites", "add"], {
    workspace,
    data: '{"idempotencyKey":"mine"}',
  });
  await runCrmCommand(favorites, { data: '{"idempotencyKey":"mine"}' }, "ws-1", api);
  assert.equal(calls[1].options?.idempotencyKey, "mine");
  assert.deepEqual(calls[1].options?.body, { idempotencyKey: "mine" });
});

test("does not inject a body key on header-first routes", async () => {
  const command = parseCrmCommand(["crm", "deals", "create"], { workspace, data: "{}" });
  const { calls, api } = recorder();
  await runCrmCommand(command, { data: "{}", "idempotency-key": "k1" }, "ws-1", api);
  assert.equal(calls[0].options?.idempotencyKey, "k1");
  assert.deepEqual(calls[0].options?.body, {});
});

test("rejects a --idempotency-key that differs from the key in --data", async () => {
  const data = '{"idempotencyKey":"body-key"}';
  const command = parseCrmCommand(["crm", "favorites", "add"], {
    workspace,
    data,
    "idempotency-key": "flag-key",
  });
  await assert.rejects(
    runCrmCommand(command, { data, "idempotency-key": "flag-key" }, "ws-1", recorder().api),
    /differs/
  );
});

test("rejects body retry keys that cannot be sent and reused as header keys", async () => {
  const { calls, api } = recorder();
  for (const idempotencyKey of ["", "  ", "key with spaces", 1]) {
    const options = { workspace, data: JSON.stringify({ idempotencyKey }) };
    const command = parseCrmCommand(["crm", "deals", "create"], options);
    await assert.rejects(runCrmCommand(command, options, "ws-1", api), /idempotencyKey in --data/);
  }
  assert.equal(calls.length, 0);
});

test("never retries or keys actions the API does not deduplicate", async (t) => {
  const stderr = quiet(t);
  const command = parseCrmCommand(["crm", "leads", "create"], { workspace, data: '{"name":"A"}' });
  const { calls, api } = recorder();
  await runCrmCommand(command, { data: '{"name":"A"}' }, "ws-1", api);
  assert.deepEqual(calls[0].options?.body, { name: "A" });
  assert.equal(calls[0].options?.idempotencyKey, undefined);
  assert.deepEqual(calls[0].options?.retry, { maxAttempts: 1 });
  assert.equal(stderr(), "");
  assert.throws(
    () =>
      parseCrmCommand(["crm", "leads", "create"], {
        workspace,
        data: "{}",
        "idempotency-key": "k",
      }),
    /does not deduplicate/
  );
});

test("reports an unconfirmed outcome instead of a retryable failure for non-deduplicated actions", async () => {
  const command = parseCrmCommand(["crm", "communications", "send", "msg-1"], {
    workspace,
    yes: true,
  });
  for (const status of [null, 502, 504]) {
    await assert.rejects(
      runCrmCommand(command, {}, "ws-1", async () => {
        throw new HttpError("Bad Gateway", status);
      }),
      (error: Error & { code?: string }) => {
        assert.equal(error.code, "OUTCOME_UNKNOWN");
        assert.match(error.message, /Check whether it was applied before running it again/);
        return true;
      }
    );
  }
  // A definite rejection is passed through unchanged.
  await assert.rejects(
    runCrmCommand(command, {}, "ws-1", async () => {
      throw new HttpError("Bad Request", 400, { detail: "Not a draft" });
    }),
    HttpError
  );
});

test("tells users to reuse the original key when a keyed write remains unconfirmed", async () => {
  const options = { workspace, data: "{}", "idempotency-key": "original-key" };
  const command = parseCrmCommand(["crm", "deals", "create"], options);
  await assert.rejects(
    runCrmCommand(command, options, "ws-1", async () => {
      throw new HttpError("Bad Gateway", 502);
    }),
    {
      code: "OUTCOME_UNKNOWN",
      message: /same request and --idempotency-key original-key/,
    }
  );
});

test("reports an unconfirmed write when the HTTP client cannot decode a success response", async (t) => {
  const fetchMock = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response('{"partial":', { status: 201 })
  );
  const options = { workspace, data: '{"name":"Example"}' };
  const command = parseCrmCommand(["crm", "leads", "create"], options);
  await assert.rejects(
    runCrmCommand(command, options, "ws-1", (path, requestOptions) =>
      request({ url: `https://corely.example/${path}`, ...requestOptions })
    ),
    { code: "OUTCOME_UNKNOWN" }
  );
  assert.equal(fetchMock.mock.callCount(), 1);
});

test("gives AI routes a longer timeout and no automatic retry", async () => {
  const { calls, api } = recorder();
  const insights = parseCrmCommand(["crm", "ai", "deal-insights", "d1"], { workspace });
  await runCrmCommand(insights, {}, "ws-1", api);
  assert.deepEqual(calls[0].options?.retry, { maxAttempts: 1 });
  assert.ok(calls[0].options?.signal instanceof AbortSignal);

  const draft = parseCrmCommand(["crm", "ai", "draft-message", "d1"], { workspace, data: "{}" });
  await runCrmCommand(draft, { data: "{}" }, "ws-1", api);
  assert.deepEqual(calls[1].options?.retry, { maxAttempts: 1 });
  assert.ok(calls[1].options?.signal instanceof AbortSignal);

  // Every route that runs the model is slow; AI settings are ordinary reads and writes.
  for (const [resource, actions] of Object.entries(crmRoutes)) {
    for (const [action, route] of Object.entries(actions)) {
      const runsModel = /(^|\/)ai\//.test(route.path) && !route.path.startsWith("ai/settings");
      assert.equal(Boolean(route.slow), runsModel, `${resource} ${action}`);
    }
  }
});

test("sends no body to routes that take none", async () => {
  const command = parseCrmCommand(["crm", "identities", "restore", "party-1"], { workspace });
  const { calls, api } = recorder();
  await runCrmCommand(command, {}, "ws-1", api);
  assert.equal(calls[0].path, "crm/identities/party-1/restore");
  assert.equal(calls[0].options?.method, "POST");
  assert.equal("body" in (calls[0].options ?? {}), false);
});

test("requires --yes for irreversible or outbound actions", () => {
  assert.throws(
    () => parseCrmCommand(["crm", "communications", "send", "msg-1"], { workspace }),
    /Pass --yes/
  );
  assert.throws(
    () => parseCrmCommand(["crm", "identities", "merge", "a", "b"], { workspace, yes: true }),
    /takes <id>/
  );
  assert.ok(
    parseCrmCommand(["crm", "identities", "merge", "a"], { workspace, yes: true, data: "{}" })
  );
  assert.throws(
    () => parseCrmCommand(["crm", "deals", "mark-won", "d1"], { workspace }),
    /Pass --yes/
  );
  assert.throws(
    () => parseCrmCommand(["crm", "leads", "convert", "l1"], { workspace }),
    /Pass --yes/
  );
  assert.throws(
    () => parseCrmCommand(["crm", "deals", "get", "d1"], { workspace, yes: true }),
    /--yes is unavailable/
  );
});

test("sends email through a mailbox only with --yes, which approves the message", async (t) => {
  quiet(t);
  const message = '{"to":["buyer@example.test"],"subject":"Offer","text":"Hello"}';
  assert.throws(
    () => parseCrmCommand(["crm", "mailboxes", "send", "mb-1"], { workspace, data: message }),
    /Pass --yes/
  );
  const command = parseCrmCommand(["crm", "mailboxes", "send", "mb-1"], {
    workspace,
    data: message,
    yes: true,
    "idempotency-key": "send-1",
  });
  const { calls, api } = recorder();
  await runCrmCommand(
    command,
    { data: message, yes: true, "idempotency-key": "send-1" },
    "ws-1",
    api
  );
  assert.equal(calls[0].path, "crm/mailboxes/mb-1/send");
  assert.equal(calls[0].options?.method, "POST");
  assert.equal(calls[0].options?.idempotencyKey, "send-1");
  assert.deepEqual(calls[0].options?.body, {
    to: ["buyer@example.test"],
    subject: "Offer",
    text: "Hello",
    approved: true,
    idempotencyKey: "send-1",
  });
});

test("reviews an email without approving or sending it", async (t) => {
  quiet(t);
  const message = '{"to":["buyer@example.test"],"subject":"Offer","text":"Hello"}';
  const command = parseCrmCommand(["crm", "mailboxes", "review", "mb-1"], {
    workspace,
    data: message,
  });
  const { calls, api } = recorder();
  await runCrmCommand(command, { data: message }, "ws-1", api);
  assert.equal(calls[0].path, "crm/mailboxes/mb-1/review");
  assert.equal((calls[0].options?.body as Record<string, unknown>).approved, undefined);
  assert.equal(typeof (calls[0].options?.body as Record<string, unknown>).idempotencyKey, "string");
});

test("refuses an approval the user withheld in --data", async () => {
  const data = '{"to":["buyer@example.test"],"subject":"Offer","approved":false}';
  const command = parseCrmCommand(["crm", "mailboxes", "send", "mb-1"], {
    workspace,
    data,
    yes: true,
  });
  const { calls, api } = recorder();
  await assert.rejects(
    runCrmCommand(command, { data, yes: true }, "ws-1", api),
    /Remove approved from --data/
  );
  assert.equal(calls.length, 0);
});

test("shares a mailbox message to a record with --yes as the confirmation", async (t) => {
  quiet(t);
  const data = '{"target":{"type":"party","id":"p-1"}}';
  const command = parseCrmCommand(["crm", "mailboxes", "share", "mb-1", "m-1"], {
    workspace,
    data,
    yes: true,
  });
  const { calls, api } = recorder();
  await runCrmCommand(command, { data, yes: true }, "ws-1", api);
  assert.equal(calls[0].path, "crm/mailboxes/mb-1/messages/m-1/share");
  assert.equal((calls[0].options?.body as Record<string, unknown>).confirmed, true);
});

test("requires confirmation only when the meeting transition cancels the meeting", async () => {
  const { calls, api } = recorder();
  const options = {
    workspace,
    data: '{"status":"CANCELED","expectedVersion":1}',
    "idempotency-key": "meeting-transition-1",
  };
  const args = ["crm", "calendar", "transition", "meeting-1"];
  const command = parseCrmCommand(args, options);
  await assert.rejects(runCrmCommand(command, options, "ws-1", api), /Pass --yes/);
  assert.equal(calls.length, 0);

  await runCrmCommand(command, { ...options, yes: true }, "ws-1", api);
  const completion = { ...options, data: '{"status":"COMPLETED","expectedVersion":1}' };
  await runCrmCommand(parseCrmCommand(args, completion), completion, "ws-1", api);
  assert.deepEqual(
    calls.map((call) => call.options?.body),
    [
      { status: "CANCELED", expectedVersion: 1, idempotencyKey: "meeting-transition-1" },
      { status: "COMPLETED", expectedVersion: 1, idempotencyKey: "meeting-transition-1" },
    ]
  );
});

test("rejects unknown actions, unsafe identifiers, and options a route does not take", () => {
  assert.throws(() => parseCrmCommand(["crm", "deals", "explode"], { workspace }), /Unknown CRM/);
  assert.throws(() => parseCrmCommand(["crm", "toString", "list"], { workspace }), /Unknown CRM/);
  assert.throws(
    () => parseCrmCommand(["crm", "deals", "get", "../x"], { workspace }),
    /identifier/
  );
  assert.throws(() => parseCrmCommand(["crm", "deals", "get", "d1"], {}), /--workspace/);
  assert.throws(() => parseCrmCommand(["crm", "deals", "create"], { workspace }), /needs --data/);
  assert.throws(
    () => parseCrmCommand(["crm", "deals", "get", "d1"], { workspace, data: "{}" }),
    /--data is unavailable/
  );
  assert.throws(
    () => parseCrmCommand(["crm", "deals", "get", "d1"], { workspace, query: ["a=b"] }),
    /--query is unavailable/
  );
  assert.throws(
    () => parseCrmCommand(["crm", "deals", "get", "d1"], { workspace, "idempotency-key": "k" }),
    /--idempotency-key is unavailable/
  );
  assert.throws(
    () =>
      parseCrmCommand(["crm", "deals", "create"], {
        workspace,
        data: "{}",
        "idempotency-key": "bad key",
      }),
    /--idempotency-key must/
  );
});

test("rejects malformed query pairs", async () => {
  const command = parseCrmCommand(["crm", "deals", "list"], { workspace, query: ["novalue"] });
  await assert.rejects(
    runCrmCommand(command, { query: ["novalue"] }, "ws-1", recorder().api),
    /key=value/
  );
});

test("reads --data inline, from a file, and rejects invalid JSON", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "corely-crm-data-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "deal.json");
  await writeFile(file, '{"title":"From file"}');
  assert.deepEqual(await readCommandData('{"title":"Inline"}'), { title: "Inline" });
  assert.deepEqual(await readCommandData(`@${file}`), { title: "From file" });
  await assert.rejects(readCommandData("{not json"), /valid JSON/);
  await assert.rejects(readCommandData(JSON.stringify('{"status":"CANCELED"}')), /JSON object/);
  await assert.rejects(
    readCommandData(`@${join(directory, "missing.json")}`),
    /readable, nonempty/
  );
});

test("shows field-level API validation errors as terminal-safe text", () => {
  const error = crmApiProblem(400, {
    detail: "Validation failed",
    code: "Common:ValidationFailed",
    validationErrors: [
      { members: ["attendees", "0"], message: "\u001b[31mInvalid email\u001b[0m\n" },
      { members: ["subject"], message: "Required" },
    ],
  });
  assert.equal(error.code, "Common:ValidationFailed");
  assert.equal(error.message, "attendees.0: Invalid email | subject: Required");
});

test("downloads binary responses to a new file and never overwrites", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "corely-crm-download-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const output = join(directory, "export.csv");
  const command = parseCrmCommand(["crm", "exports", "download", "exp-1"], { workspace, output });
  const calls: Call[] = [];
  const api = async (path: string, options?: Record<string, unknown>) => {
    calls.push({ path, options });
    return new Response("id,name\n1,Acme\n");
  };
  assert.deepEqual(await runCrmCommand(command, { output }, "ws-1", api), {
    file: output,
    bytes: 15,
  });
  assert.equal(calls[0].path, "crm/exports/exp-1/download");
  assert.equal(calls[0].options?.parseJson, false);
  assert.equal(await readFile(output, "utf8"), "id,name\n1,Acme\n");
  await assert.rejects(runCrmCommand(command, { output }, "ws-1", api), /new file/);
  assert.throws(
    () => parseCrmCommand(["crm", "exports", "download", "exp-1"], { workspace }),
    /needs --output/
  );
});

test("covers every route in help and keeps paths under the CRM API", () => {
  const help = crmHelp();
  for (const [resource, actions] of Object.entries(crmRoutes)) {
    for (const [action, route] of Object.entries(actions)) {
      assert.ok(help.includes(`corely crm ${resource} ${action}`), `${resource} ${action}`);
      assert.match(route.path, /^[a-z-]+(?:\/(?::[A-Za-z]+|[a-z-]+))*$/, route.path);
      assert.ok(!route.download || route.method === "GET");
    }
  }
});

test("sends a partial edit and a company link with UUID retry keys", async (t) => {
  const stderr = quiet(t);
  const { calls, api } = recorder();
  const edit = { linkVersion: 3, fields: { companyName: "Acme", phone: null } };
  const link = { linkVersion: 4, title: "Inquiry", companyId: "company-1" };
  for (const [action, payload] of [
    ["update", edit],
    ["update-links", link],
  ] as const) {
    const options = { workspace, data: JSON.stringify(payload) };
    const args = ["crm", "leads", action, "lead-1"];
    const command = parseCrmCommand(args, options);
    await runCrmCommand(command, options, workspace, api);
    const key = calls.at(-1)?.options?.idempotencyKey as string;
    assert.match(key, /^[0-9a-f-]{36}$/);
    assert.match(stderr(), new RegExp(`--idempotency-key ${key}`));
    assert.deepEqual(calls.at(-1)?.options?.body, { ...payload, idempotencyKey: key });
    assert.throws(
      () => parseCrmCommand(args, { ...options, "idempotency-key": "invalid" }),
      /UUID/
    );
  }
  assert.deepEqual(
    calls.map(({ path, options }) => [path, options?.method]),
    [
      ["crm/leads/lead-1", "PATCH"],
      ["crm/leads/lead-1/links", "POST"],
    ]
  );
});

test("changes lead status with the expected status and advertises lead notes in help", async () => {
  const { calls, api } = recorder();
  const body = { expectedStatus: "NEW", status: "QUALIFIED" };
  const options = { workspace, data: JSON.stringify(body) };
  const command = parseCrmCommand(["crm", "leads", "update-status", "lead-1"], options);
  await runCrmCommand(command, options, workspace, api);
  assert.deepEqual(calls, [
    {
      path: "crm/leads/lead-1/status",
      options: { method: "POST", body, retry: { maxAttempts: 1 } },
    },
  ]);
  const leadHelp = crmHelp(true);
  assert.match(leadHelp, /crm leads update-links/);
  assert.match(leadHelp, /crm activities create[^\n]*\n[^\n]*lead note: type "NOTE", leadId/);
  assert.match(leadHelp, /crm timeline get/);
  assert.doesNotMatch(leadHelp, /crm deals list/);
});
