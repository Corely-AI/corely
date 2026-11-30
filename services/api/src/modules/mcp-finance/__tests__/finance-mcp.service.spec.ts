import { EnvService, validateEnv } from "@corely/config";
import {
  FinanceMcpDraftProposalSchema,
  FinanceMcpToolNames,
  remoteMcpInvoiceReadScope,
  remoteMcpInvoiceWriteScope,
  type RemoteMcpScope,
} from "@corely/contracts";
import type { ExtKvPort } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { ForbiddenException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { FinanceMcpActor, FinanceMcpDomain } from "../application/finance-mcp-domain";
import { FinanceMcpService } from "../application/finance-mcp.service";

const actor: FinanceMcpActor = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  userId: "user-a",
};
const input = { customer: "synthetic customer" };
const names = FinanceMcpToolNames.invoices;
const browser = { transport: "browser" } as const;
const remote = (...scopes: RemoteMcpScope[]) => ({
  transport: "remote" as const,
  grantId: "grant-a",
  scopes,
});

function fixture() {
  const config = validateEnv({
    DATABASE_URL: "postgresql://localhost/test",
    WEB_BASE_URL: "https://backoffice.example.test",
    BACKOFFICE_WEBMCP_ENABLED: "true",
    CORELY_REMOTE_MCP_TRANSPORT_ENABLED: "true",
    CORELY_MCP_INVOICE_READ_ENABLED: "true",
    CORELY_MCP_INVOICE_WRITE_ENABLED: "true",
    CORELY_MCP_INVOICE_APPROVAL_EPOCH: "epoch-1",
  });
  const domain = {
    name: "invoices",
    flags: { read: "CORELY_MCP_INVOICE_READ_ENABLED", write: "CORELY_MCP_INVOICE_WRITE_ENABLED" },
    epoch: "CORELY_MCP_INVOICE_APPROVAL_EPOCH",
    scopes: { read: remoteMcpInvoiceReadScope, write: remoteMcpInvoiceWriteScope },
    tools: [
      { name: names.lookup, description: "Read", schema: z.object({}).strict() },
      {
        name: names.createDraft,
        description: "Propose",
        schema: z.object({ customer: z.string() }).strict(),
        operation: "invoice.createDraft",
      },
    ],
    authorize: vi.fn(async (): Promise<void> => undefined),
    lookup: vi.fn(async () => ({ invoices: [] })),
    prepare: vi.fn(async () => ({
      preview: { before: null, after: input },
      precondition: "proof",
    })),
    apply: vi.fn(async () => ({
      id: "invoice-id",
      sourceUrl: "https://backoffice.example.test/invoices/id",
    })),
  } satisfies FinanceMcpDomain;
  const rows = new Map<string, Awaited<ReturnType<ExtKvPort["set"]>>>();
  const key = ({ tenantId, moduleId, scope, key }: Parameters<ExtKvPort["get"]>[0]) =>
    JSON.stringify([tenantId, moduleId, scope, key]);
  const storage: Pick<ExtKvPort, "get" | "set"> = {
    get: async (locator) => rows.get(key(locator)) ?? null,
    set: async (change) => {
      const row = { ...change, id: change.key, createdAt: new Date(), updatedAt: new Date() };
      rows.set(key(change), row);
      return row;
    },
  };
  const tx = {} as TransactionContext;
  const identity = {
    enabled: () => true,
    assertActiveGrant: vi.fn(async (): Promise<void> => undefined),
  };
  const audit = { log: vi.fn(async () => {}) };
  const clock = { now: vi.fn(() => new Date("2026-11-30T09:00:00Z")) };
  const lock = { acquire: vi.fn(async () => {}) };
  const service = new FinanceMcpService(
    [domain],
    new EnvService(config),
    identity,
    storage,
    { withinTransaction: (fn) => fn(tx) },
    audit,
    clock,
    lock
  );
  const propose = async (caller = browser as Parameters<FinanceMcpService["call"]>[3]) =>
    FinanceMcpDraftProposalSchema.parse(
      await service.call(names.createDraft, input, actor, caller)
    );
  return { service, domain, identity, audit, config, clock, tx, lock, propose };
}

describe("Finance MCP approvals", () => {
  it("separates discovery and execution by scope and flags", async () => {
    const { service, config } = fixture();
    expect((await service.discover(actor, remote("tasks.read"))).tools).toEqual([]);
    const lookupOnly = remote(remoteMcpInvoiceReadScope);
    expect((await service.discover(actor, lookupOnly)).tools).toEqual([names.lookup]);
    await expect(service.call(names.createDraft, input, actor, lookupOnly)).rejects.toHaveProperty(
      "status",
      403
    );
    const writeOnly = remote(remoteMcpInvoiceWriteScope);
    expect((await service.discover(actor, writeOnly)).tools).toEqual([names.createDraft]);
    await expect(service.call(names.lookup, {}, actor, writeOnly)).rejects.toHaveProperty(
      "status",
      403
    );
    await expect(
      service.call(names.lookup, { workspaceId: "forged" }, actor, lookupOnly)
    ).rejects.toHaveProperty("status", 400);
    config.CORELY_MCP_INVOICE_WRITE_ENABLED = false;
    expect((await service.discover(actor, browser)).tools).toEqual([names.lookup]);
    config.BACKOFFICE_WEBMCP_ENABLED = false;
    expect((await service.discover(actor, browser)).tools).toEqual([]);
    expect((await service.discover(actor, lookupOnly)).tools).toEqual([names.lookup]);
  });

  it("returns a review link and commits the stored payload once", async () => {
    const { service, propose, domain, audit, lock, tx } = fixture();
    const proposal = await propose();
    expect(proposal.reviewUrl).toContain("/settings/mcp-draft-approvals/");
    expect(domain.apply).not.toHaveBeenCalled();
    expect((await service.view(proposal.id, actor)).preview).toEqual({
      before: null,
      after: input,
    });
    for (const other of [
      { ...actor, userId: "other" },
      { ...actor, workspaceId: "other" },
      { ...actor, tenantId: "other" },
    ]) {
      await expect(service.confirm(proposal.id, other)).rejects.toHaveProperty("status", 404);
    }
    const confirmed = await service.confirm(proposal.id, actor);
    expect(confirmed).toMatchObject({
      state: "confirmed",
      preview: {},
      result: { id: "invoice-id" },
    });
    expect(await service.confirm(proposal.id, actor)).toEqual(confirmed);
    expect(domain.apply).toHaveBeenCalledTimes(1);
    expect(domain.apply).toHaveBeenCalledWith(
      { operation: "invoice.createDraft", input },
      actor,
      tx,
      "proof"
    );
    expect(lock.acquire).toHaveBeenCalledWith(expect.any(String), tx);
    expect(audit.log).toHaveBeenCalledTimes(1);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: actor.userId,
        entityId: "invoice-id",
        metadata: { workspaceId: actor.workspaceId, transport: "browser" },
      }),
      tx
    );
  });

  it("fails closed after cancellation, expiry, epoch rotation, and permission or grant loss", async () => {
    const { service, propose, domain, identity, config, clock, tx } = fixture();
    const cancelled = await propose();
    expect((await service.cancel(cancelled.id, actor)).state).toBe("cancelled");
    await expect(service.confirm(cancelled.id, actor)).rejects.toHaveProperty("status", 409);

    const expired = await propose();
    const now = new Date("2026-11-30T09:05:00Z");
    clock.now.mockReturnValue(now);
    expect((await service.view(expired.id, actor)).state).toBe("expired");
    await expect(service.confirm(expired.id, actor)).rejects.toHaveProperty("status", 410);

    const rolledBack = await propose();
    config.CORELY_MCP_INVOICE_APPROVAL_EPOCH = "epoch-2";
    await expect(service.confirm(rolledBack.id, actor)).rejects.toHaveProperty("status", 410);

    const revoked = await propose(remote(remoteMcpInvoiceWriteScope));
    identity.assertActiveGrant.mockRejectedValueOnce(new ForbiddenException());
    await expect(service.confirm(revoked.id, actor)).rejects.toHaveProperty("status", 403);
    expect(identity.assertActiveGrant).toHaveBeenCalledWith(
      actor,
      "grant-a",
      remoteMcpInvoiceWriteScope,
      tx
    );
    domain.authorize.mockRejectedValueOnce(new ForbiddenException());
    await expect(service.confirm(revoked.id, actor)).rejects.toHaveProperty("status", 403);
    expect(domain.apply).not.toHaveBeenCalled();
  });
});
