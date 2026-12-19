import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { crmHelp, crmRoutes, parseCrmCommand, readCrmData, runCrmCommand } from "./crm-commands";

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

test("fills record identifiers and the selected workspace into the path", async () => {
  const command = parseCrmCommand(["crm", "channel-templates", "update", "tpl-1"], {
    workspace,
    data: '{"name":"Welcome"}',
  });
  const { calls, api } = recorder();
  await runCrmCommand(
    command,
    { data: '{"name":"Welcome"}', "idempotency-key": "k1" },
    "ws-1",
    api
  );
  assert.equal(calls[0].path, "crm/workspaces/ws-1/channel-templates/tpl-1");
  assert.equal(calls[0].options?.method, "PATCH");
  assert.deepEqual(calls[0].options?.body, { name: "Welcome" });
  assert.equal(calls[0].options?.idempotencyKey, "k1");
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

test("keeps a caller-supplied body key and does not inject keys into other bodies", async () => {
  const { calls, api } = recorder();
  const favorites = parseCrmCommand(["crm", "favorites", "add"], {
    workspace,
    data: '{"idempotencyKey":"mine"}',
  });
  await runCrmCommand(
    favorites,
    { data: '{"idempotencyKey":"mine"}', "idempotency-key": "header" },
    "ws-1",
    api
  );
  assert.deepEqual(calls[0].options?.body, { idempotencyKey: "mine" });

  const lead = parseCrmCommand(["crm", "leads", "create"], { workspace, data: '{"name":"A"}' });
  await runCrmCommand(lead, { data: '{"name":"A"}', "idempotency-key": "header" }, "ws-1", api);
  assert.deepEqual(calls[1].options?.body, { name: "A" });
  assert.equal(calls[1].options?.idempotencyKey, "header");
});

test("sends no body to routes that take none", async () => {
  const command = parseCrmCommand(["crm", "identities", "restore", "party-1"], { workspace });
  const { calls, api } = recorder();
  await runCrmCommand(command, { "idempotency-key": "k" }, "ws-1", api);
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
    () => parseCrmCommand(["crm", "deals", "get", "d1"], { workspace, yes: true }),
    /--yes is unavailable/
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
  assert.deepEqual(await readCrmData('{"title":"Inline"}'), { title: "Inline" });
  assert.deepEqual(await readCrmData(`@${file}`), { title: "From file" });
  await assert.rejects(readCrmData("{not json"), /valid JSON/);
  await assert.rejects(readCrmData(`@${join(directory, "missing.json")}`), /readable, nonempty/);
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
