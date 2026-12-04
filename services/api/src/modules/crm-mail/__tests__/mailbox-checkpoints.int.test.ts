import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaService, EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import type { NormalizedEmailMessage } from "@corely/integrations-core";
import {
  createImportTestContext,
  type ImportTestContext,
} from "../../crm/__tests__/crm-import-test-context";
import { PrismaCrmMailboxRepositoryAdapter } from "../infrastructure/prisma/prisma-crm-mailbox-repository.adapter";
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
describe("Atomic CRM mailbox checkpoints (PostgreSQL)", () => {
  let t: ImportTestContext, repo: PrismaCrmMailboxRepositoryAdapter, kv: ExtKvPort;
  beforeAll(async () => {
    t = await createImportTestContext();
    kv = t.module.get<ExtKvPort>(EXT_KV_PORT);
    repo = new PrismaCrmMailboxRepositoryAdapter(t.module.get<PrismaService>(PrismaService), kv);
  });
  afterAll(async () => {
    await t?.close();
  });
  async function mailbox(label: string) {
    const owner = await t.org(label);
    const connection = (
      await t.api
        .post("/integrations/connections")
        .set(owner.auth)
        .send({
          workspaceId: owner.workspaceId,
          kind: "google_gmail",
          authMethod: "oauth2",
          secret: "synthetic-token",
        })
        .expect(201)
    ).body as { connection: { id: string } };
    const row = await repo.createMailbox({
      tenantId: owner.tenantId,
      workspaceId: owner.workspaceId,
      integrationConnectionId: connection.connection.id,
      providerKind: "google_gmail",
      address: "sales@example.test",
    });
    return { ...owner, mailboxId: row.id };
  }
  const message = (externalId: string): NormalizedEmailMessage => ({
    externalId,
    threadId: "thread",
    subject: "Synthetic " + externalId,
    from: { email: "sender@example.test" },
    to: [{ email: "sales@example.test" }],
    cc: [],
    bcc: [],
    snippet: "Synthetic preview",
    receivedAt: "2026-12-04T10:00:00.000Z",
  });
  it("serializes checkpoints even when the terminal cursor remains null and deduplicates replayed messages", async () => {
    const owner = await mailbox("crm-sync-cas");
    const first = await repo.upsertSyncedMessages({
      ...owner,
      messages: [message("one")],
      cursor: "next",
      expectedCursor: null,
      expectedSyncVersion: 0,
    });
    expect(first.mailbox.syncVersion).toBe(1);
    await expect(
      repo.upsertSyncedMessages({
        ...owner,
        messages: [message("stale")],
        cursor: "stale",
        expectedCursor: null,
        expectedSyncVersion: 0,
      })
    ).rejects.toThrow("checkpoint changed");
    const terminal = await repo.upsertSyncedMessages({
      ...owner,
      messages: [message("one")],
      cursor: null,
      expectedCursor: "next",
      expectedSyncVersion: 1,
    });
    expect(terminal.mailbox).toMatchObject({ syncCursor: null, syncVersion: 2 });
    expect(await t.db.client.crmMailMessage.count({ where: { mailboxId: owner.mailboxId } })).toBe(
      1
    );
    const concurrent = await Promise.allSettled(
      [1, 2].map(() =>
        repo.upsertSyncedMessages({
          ...owner,
          messages: [],
          cursor: null,
          expectedCursor: null,
          expectedSyncVersion: 2,
        })
      )
    );
    expect(concurrent.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(concurrent.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect((await repo.findMailboxById(owner.tenantId, owner.mailboxId))?.syncVersion).toBe(3);
  });
  it("rolls back threads, messages, cursor and revision after a checkpoint storage failure", async () => {
    const owner = await mailbox("crm-sync-rollback");
    const original = kv.set.bind(kv);
    const failure = vi.spyOn(kv, "set").mockImplementation(async (input, tx) => {
      if (input.moduleId === "crm-mail" && input.key === "version")
        throw new Error("Synthetic checkpoint outage");
      return original(input, tx);
    });
    try {
      await expect(
        repo.upsertSyncedMessages({
          ...owner,
          messages: [message("rollback")],
          cursor: "next",
          expectedCursor: null,
          expectedSyncVersion: 0,
        })
      ).rejects.toThrow("Synthetic checkpoint outage");
    } finally {
      failure.mockRestore();
    }
    expect(await t.db.client.crmMailThread.count({ where: { mailboxId: owner.mailboxId } })).toBe(
      0
    );
    expect(await t.db.client.crmMailMessage.count({ where: { mailboxId: owner.mailboxId } })).toBe(
      0
    );
    expect(await repo.findMailboxById(owner.tenantId, owner.mailboxId)).toMatchObject({
      syncCursor: null,
      syncVersion: 0,
    });
    expect(
      (
        await repo.upsertSyncedMessages({
          ...owner,
          messages: [message("rollback")],
          cursor: "next",
          expectedCursor: null,
          expectedSyncVersion: 0,
        })
      ).mailbox.syncVersion
    ).toBe(1);
  });
  it("rejects foreign tenant/workspace persistence before writing a thread", async () => {
    const owner = await mailbox("crm-sync-owner"),
      foreign = await mailbox("crm-sync-foreign");
    for (const scope of [
      { tenantId: foreign.tenantId, workspaceId: owner.workspaceId },
      { tenantId: owner.tenantId, workspaceId: foreign.workspaceId },
    ]) {
      await expect(
        repo.upsertSyncedMessages({
          ...scope,
          mailboxId: owner.mailboxId,
          messages: [message("foreign")],
          cursor: "foreign",
          expectedCursor: null,
          expectedSyncVersion: 0,
        })
      ).rejects.toThrow("Mailbox not found");
    }
    expect(await t.db.client.crmMailMessage.count({ where: { mailboxId: owner.mailboxId } })).toBe(
      0
    );
  });
});
