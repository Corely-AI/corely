import assert from "node:assert/strict";
import { test } from "node:test";
import { runAgentCommand } from "./agent-commands";

test("passes JSON input through the scoped agent operation route", async () => {
  const agentId = "3456ed7e-c9c4-48b0-8023-c3319f705555";
  const input = { requestId: "cash-request", requestVersion: 2 };
  await runAgentCommand(
    ["operations", "run", "bookkeeping.cash-entry.draft"],
    { tenant: "tenant", workspace: "workspace", agent: agentId, data: JSON.stringify(input) },
    async (path, request) => {
      assert.equal(path, "operations/bookkeeping.cash-entry.draft");
      assert.equal(request.method, "POST");
      assert.deepEqual(request.body, { tenantId: "tenant", workspaceId: "workspace", input });
      return { status: "Draft" };
    },
    async () => ({ get: () => "synthetic-agent-secret", save: () => undefined }),
    async () => assert.fail("An agent operation must use the agent credential")
  );
});

const scheduledOptions = {
  tenant: "synthetic-tenant",
  workspace: "synthetic-workspace",
  agent: "3456ed7e-c9c4-48b0-8023-c3319f705555",
  scheduled: true,
  "run-id": "ae4c245e-9e54-4f2c-9a9e-c259d6d4aabc",
};

test("uses a separate keyring entry to exchange and use one scheduled execution credential", async () => {
  const secret = "z".repeat(43);
  const runScope = {
    tenantId: scheduledOptions.tenant,
    workspaceId: scheduledOptions.workspace,
    runId: scheduledOptions["run-id"],
  };
  const paths: string[] = [];
  const result = await runAgentCommand(
    ["operations", "run", "support.tickets.read"],
    { ...scheduledOptions, data: '{"ticketId":"synthetic-ticket"}' },
    async (path, request) => {
      paths.push(path);
      if (path === "scheduled-support/credentials") {
        assert.equal(
          request.accessToken,
          `corely-support-agent.${scheduledOptions.agent}.bootstrap`
        );
        assert.deepEqual(request.body, { ...runScope, action: "support.tickets.read" });
        return { secret, expiresAt: "2026-12-30T12:00:00.000Z" };
      }
      assert.equal(request.accessToken, `corely-support-run.${scheduledOptions.agent}.${secret}`);
      assert.deepEqual(request.body, { ...runScope, input: { ticketId: "synthetic-ticket" } });
      return { result: "synthetic" };
    },
    async (account) => {
      assert.deepEqual(JSON.parse(account), [
        scheduledOptions.tenant,
        scheduledOptions.workspace,
        scheduledOptions.agent,
        "scheduled-support",
      ]);
      return {
        get: () => "bootstrap",
        save: () => assert.fail("Do not persist execution credentials"),
      };
    },
    async () => assert.fail("A scheduled command must not read the manager credential")
  );
  assert.deepEqual(paths, [
    "scheduled-support/credentials",
    "scheduled-support/operations/support.tickets.read",
  ]);
  assert.deepEqual(result, { result: "synthetic" });
});

test("rejects unsafe scheduled commands before reading credentials", async () => {
  const api = async () => assert.fail("Invalid commands must not call the API");
  const keyring = async () => assert.fail("Invalid commands must not read credentials");
  const manager = async () => assert.fail("Invalid commands must not read the manager credential");
  await assert.rejects(
    runAgentCommand(
      ["capabilities", "list"],
      { ...scheduledOptions, "run-id": undefined },
      api,
      keyring,
      manager
    ),
    { code: "USAGE", message: "Specify --run-id with the same UUID for the scheduled run." }
  );
  await assert.rejects(
    runAgentCommand(
      ["operations", "run", "support.reply.send"],
      scheduledOptions,
      api,
      keyring,
      manager
    ),
    { code: "OPERATION_UNAVAILABLE" }
  );
  await assert.rejects(
    runAgentCommand(
      ["grants", "renew"],
      { ...scheduledOptions, "run-id": undefined, days: "31" },
      api,
      keyring,
      manager
    ),
    { code: "USAGE", message: "Specify --days from 1 to 30 to renew a scheduled support grant." }
  );
});
