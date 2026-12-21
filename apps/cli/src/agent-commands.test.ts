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
