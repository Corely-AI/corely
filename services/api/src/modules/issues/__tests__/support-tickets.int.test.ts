import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PrismaAuditAdapter,
  PrismaExtEntityLinkAdapter,
  PrismaExtKvAdapter,
  PrismaOutboxAdapter,
  PrismaService,
  PrismaUnitOfWork,
} from "@corely/data";
import { SupportAttachmentCleanupEvent, SupportResponseDueEvent } from "@corely/contracts";
import { PrismaDocumentRepoAdapter } from "../../documents/infrastructure/prisma/prisma-document-repo.adapter";
import { PrivateEmailOriginalsAdapter } from "../../documents/infrastructure/prisma/private-email-originals.adapter";
import { SupportTicketDocumentsAdapter } from "../../documents/infrastructure/prisma/support-ticket-documents.adapter";
import { SupportAttachmentsUseCase } from "../application/support/support-attachments.usecase";
import { PrismaIssueAttachmentRepositoryAdapter } from "../infrastructure/prisma/prisma-issue-attachment-repository.adapter";
import { PrismaIssueCommentRepositoryAdapter } from "../infrastructure/prisma/prisma-issue-comment-repository.adapter";
import { PrismaIssueRepositoryAdapter } from "../infrastructure/prisma/prisma-issue-repository.adapter";
import { PrismaSupportTicketRepositoryAdapter } from "../infrastructure/prisma/prisma-support-ticket-repository.adapter";
import { SupportAccessService } from "../application/support/support-access.service";
import { SupportDeskUseCase } from "../application/support/support-desk.usecase";
import { SupportLinksService } from "../application/support/support-links.service";
import { SupportMessagesUseCase } from "../application/support/support-messages.usecase";
import { SupportSettingsStore } from "../application/support/support-settings.store";
import { SupportTicketsUseCase } from "../application/support/support-tickets.usecase";

const databaseUrl = process.env.HELPDESK_TEST_DATABASE_URL;
const OWN = ["helpdesk.own.read", "helpdesk.own.submit"];
const AGENT = [...OWN, "helpdesk.queue.manage"];

describe.skipIf(!databaseUrl)("helpdesk tickets on isolated PostgreSQL", () => {
  let prisma: PrismaService;

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (
      !["localhost", "127.0.0.1", "::1"].includes(url.hostname) ||
      !/^\/helpdesk_test_[a-z0-9_]+$/.test(url.pathname)
    ) {
      throw new Error("Expected a disposable local helpdesk_test_* database");
    }
    if (process.env.OUTBOX_DISPATCH_DRIVER === "cloudtasks") {
      throw new Error("Disable external outbox dispatch for this suite");
    }
    const oldUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = url.toString();
    try {
      prisma = new PrismaService();
    } finally {
      if (oldUrl) process.env.DATABASE_URL = oldUrl;
      else delete process.env.DATABASE_URL;
    }
    await prisma.$connect();
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  function build() {
    const tenantId = randomUUID();
    const workspaceId = randomUUID();
    const users = {
      employee: randomUUID(),
      other: randomUUID(),
      agentA: randomUUID(),
      agentB: randomUUID(),
    };
    const grants = new Map([
      [users.employee, OWN],
      [users.other, OWN],
      [users.agentA, AGENT],
      [users.agentB, AGENT],
    ]);
    const access = new SupportAccessService(
      {
        execute: async (ctx: { userId?: string }) => ({
          permissions: { allowAll: false, allowed: grants.get(ctx.userId ?? "") ?? [], denied: [] },
        }),
      } as never,
      { getTenantEntitlement: async () => ({ isAppEnabled: () => true }) } as never
    );
    const repo = new PrismaSupportTicketRepositoryAdapter(prisma);
    const uow = new PrismaUnitOfWork(prisma);
    const audit = new PrismaAuditAdapter(prisma);
    const clock = { now: () => new Date() };
    const settings = new SupportSettingsStore(new PrismaExtKvAdapter(prisma));
    const links = new SupportLinksService(new PrismaExtEntityLinkAdapter(prisma), {
      task: { canRead: async (id) => /^task-\d+$/.test(id) },
    });
    const published: Array<{ dedupeKey: string; recipientUserIds: string[] }> = [];
    const tickets = new SupportTicketsUseCase(
      access,
      repo,
      new PrismaIssueAttachmentRepositoryAdapter(prisma),
      uow,
      audit,
      new PrismaOutboxAdapter(prisma),
      clock,
      settings,
      links,
      { publish: async (intent) => void published.push(intent as (typeof published)[number]) }
    );
    const messages = new SupportMessagesUseCase(access, tickets, repo, uow, audit, clock, {
      detailPublished: async () => {
        throw new Error("Knowledge is not configured in this fixture");
      },
    });
    let rejectLinkAudit = false;
    const desk = new SupportDeskUseCase(
      access,
      tickets,
      links,
      settings,
      repo,
      uow,
      {
        log: async (entry, tx) => {
          if (rejectLinkAudit) throw new Error("Audit unavailable");
          return audit.log(entry, tx);
        },
      },
      clock
    );
    const objects = new Map<string, Buffer>();
    const storage = {
      provider: () => "gcs",
      bucket: () => "helpdesk-test",
      putObject: async ({ objectKey, bytes }: { objectKey: string; bytes: Buffer }) =>
        void objects.set(objectKey, bytes),
      createSignedDownloadUrl: async ({ objectKey }: { objectKey: string }) => ({
        url: `https://files.invalid/${objectKey}`,
      }),
      deleteObjectsByPrefix: async ({ prefix }: { prefix: string }) => {
        for (const key of objects.keys()) {
          if (key.startsWith(prefix)) objects.delete(key);
        }
      },
    };
    const images = new SupportAttachmentsUseCase(
      access,
      tickets,
      repo,
      new PrismaIssueAttachmentRepositoryAdapter(prisma),
      new SupportTicketDocumentsAdapter(
        new PrivateEmailOriginalsAdapter(
          prisma,
          storage as never,
          { STORAGE_KEY_PREFIX: "test" } as never
        )
      ),
      uow,
      audit,
      clock,
      new PrismaOutboxAdapter(prisma)
    );
    const as = (userId: string, ws = workspaceId) => ({ tenantId, workspaceId: ws, userId });
    return {
      tenantId,
      workspaceId,
      users,
      tickets,
      images,
      messages,
      desk,
      repo,
      published,
      objects,
      as,
      rejectLinkAudit: (value: boolean) => {
        rejectLinkAudit = value;
      },
    };
  }

  it("stores tickets once, scopes them to the workspace and hides them from Issues", async () => {
    const h = build();
    const input = {
      category: "NETWORK" as const,
      title: "Office wifi is down",
      description: "Second floor, since this morning.",
      idempotencyKey: randomUUID(),
    };
    const [first, second] = await Promise.all([
      h.tickets.submit(input, h.as(h.users.employee)),
      h.tickets.submit(input, h.as(h.users.employee)),
    ]);
    const id = first.ticket.id;
    expect(second.ticket.id).toBe(id);
    expect(await prisma.issue.count({ where: { tenantId: h.tenantId } })).toBe(1);
    expect(await prisma.issueActivity.count({ where: { issueId: id } })).toBe(1);
    expect(
      await prisma.outboxEvent.count({
        where: { tenantId: h.tenantId, eventType: SupportResponseDueEvent },
      })
    ).toBe(1);
    expect(await prisma.auditLog.count({ where: { tenantId: h.tenantId, entityId: id } })).toBe(1);

    // Another workspace and another tenant cannot read it.
    expect(await h.repo.find({ tenantId: h.tenantId, workspaceId: randomUUID() }, id)).toBeNull();
    expect(
      await h.repo.find({ tenantId: randomUUID(), workspaceId: h.workspaceId }, id)
    ).toBeNull();
    await expect(h.tickets.detail(id, h.as(h.users.other))).rejects.toMatchObject({ status: 404 });

    // Existing Issues reads never return a support ticket, in or out of its workspace.
    const issues = new PrismaIssueRepositoryAdapter(prisma);
    expect(await issues.findById(h.tenantId, id, h.workspaceId)).toBeNull();
    expect(await issues.findById(h.tenantId, id)).toBeNull();
    const listed = await issues.list(
      h.tenantId,
      { workspaceId: h.workspaceId },
      { page: 1, pageSize: 20 }
    );
    expect(listed.total).toBe(0);
  });

  it("keeps existing Issues rows and comments working with the new columns", async () => {
    const h = build();
    const issues = new PrismaIssueRepositoryAdapter(prisma);
    const now = new Date();
    const legacy = await issues.create({
      id: randomUUID(),
      tenantId: h.tenantId,
      title: "Field issue",
      status: "NEW",
      priority: "MEDIUM",
      siteType: "FIELD",
      createdAt: now,
      updatedAt: now,
    });
    const comments = new PrismaIssueCommentRepositoryAdapter(prisma);
    await comments.create({
      id: randomUUID(),
      tenantId: h.tenantId,
      issueId: legacy.id,
      body: "Operator note",
      createdByUserId: h.users.agentA,
      createdAt: now,
    });
    const row = await prisma.issueComment.findFirstOrThrow({ where: { issueId: legacy.id } });
    expect(row.visibility).toBe("INTERNAL");
    expect((await issues.findById(h.tenantId, legacy.id))?.title).toBe("Field issue");
    expect((await issues.list(h.tenantId, {}, { page: 1, pageSize: 20 })).total).toBe(1);
    // A legacy issue is not a support ticket and cannot be reached through Helpdesk.
    expect(
      await h.repo.find({ tenantId: h.tenantId, workspaceId: h.workspaceId }, legacy.id)
    ).toBeNull();
    await expect(h.tickets.detail(legacy.id, h.as(h.users.agentA))).rejects.toMatchObject({
      status: 404,
    });
  });

  it("lets exactly one of two concurrent assignments win", async () => {
    const h = build();
    const { ticket } = await h.tickets.submit(
      {
        category: "ACCESS",
        title: "Locked account",
        description: "After leave.",
        idempotencyKey: randomUUID(),
      },
      h.as(h.users.employee)
    );
    const assign = (agent: string) =>
      h.tickets.command(
        ticket.id,
        { action: "assign", version: 0, assigneeUserId: agent },
        h.as(agent)
      );
    const results = await Promise.allSettled([assign(h.users.agentA), assign(h.users.agentB)]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find(
      (result) => result.status === "rejected"
    ) as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ response: { code: "Helpdesk:STALE_VERSION" } });
    const stored = await prisma.issue.findUniqueOrThrow({ where: { id: ticket.id } });
    expect(stored.version).toBe(1);
    expect(
      await prisma.issueActivity.count({ where: { issueId: ticket.id, type: "ASSIGNED" } })
    ).toBe(1);
    expect(h.published.filter((n) => n.dedupeKey.startsWith("helpdesk.assign:"))).toHaveLength(0);
  });

  it("stores replies and notes separately and deduplicates concurrent retries", async () => {
    const h = build();
    const { ticket } = await h.tickets.submit(
      {
        category: "SOFTWARE",
        title: "License expired",
        description: "Design tool.",
        idempotencyKey: randomUUID(),
      },
      h.as(h.users.employee)
    );
    const reply = {
      visibility: "REPLY" as const,
      body: "Renewed, please retry.",
      idempotencyKey: randomUUID(),
    };
    await Promise.allSettled([
      h.messages.post(ticket.id, reply, h.as(h.users.agentA)),
      h.messages.post(ticket.id, reply, h.as(h.users.agentA)),
    ]);
    await h.messages.post(
      ticket.id,
      {
        visibility: "INTERNAL",
        body: "Renewal cost approved verbally.",
        idempotencyKey: randomUUID(),
      },
      h.as(h.users.agentA)
    );
    expect(await prisma.issueComment.count({ where: { issueId: ticket.id } })).toBe(2);
    const mine = await h.tickets.detail(ticket.id, h.as(h.users.employee));
    expect(mine.messages.map((m) => m.body)).toEqual(["Renewed, please retry."]);
    expect((await h.tickets.detail(ticket.id, h.as(h.users.agentB))).messages).toHaveLength(2);
    const stored = await prisma.issue.findUniqueOrThrow({ where: { id: ticket.id } });
    expect(stored.supportRespondedAt).not.toBeNull();
    // Search matches ticket text only, never a message or note.
    const search = (q: string) => h.tickets.list({ view: "queue", q }, h.as(h.users.agentA));
    expect((await search("license")).total).toBe(1);
    expect((await search("verbally")).total).toBe(0);
    expect((await search("Renewed")).total).toBe(0);
  });

  it("keeps images private to the ticket and holds the limit under concurrent uploads", async () => {
    const h = build();
    const { ticket } = await h.tickets.submit(
      {
        category: "HARDWARE",
        title: "Cracked screen",
        description: "See the photo.",
        idempotencyKey: randomUUID(),
      },
      h.as(h.users.employee)
    );
    const add = (idempotencyKey: string) =>
      h.images.add(
        ticket.id,
        {
          name: "screen.png",
          mediaType: "image/png",
          base64: Buffer.concat([
            Buffer.from("89504e470d0a1a0a", "hex"),
            Buffer.from(idempotencyKey),
          ]).toString("base64"),
          idempotencyKey,
        },
        h.as(h.users.employee)
      );
    const retried = randomUUID();
    await Promise.all([add(retried), add(retried)]);
    expect(await prisma.issueAttachment.count({ where: { issueId: ticket.id } })).toBe(1);

    const results = await Promise.allSettled(Array.from({ length: 7 }, () => add(randomUUID())));
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(4);
    const rows = await prisma.issueAttachment.findMany({ where: { issueId: ticket.id } });
    expect(rows).toHaveLength(5);

    const files = await prisma.file.findMany({
      where: { documentId: { in: rows.map((row) => row.documentId) } },
    });
    expect(files).toHaveLength(5);
    expect(files.every((file) => !file.isPublic)).toBe(true);
    const cleanups = await prisma.outboxEvent.findMany({
      where: { tenantId: h.tenantId, eventType: SupportAttachmentCleanupEvent },
    });
    expect(cleanups.length).toBeGreaterThan(5);
    for (const cleanup of cleanups) {
      await h.images.cleanup(h.tenantId, JSON.parse(cleanup.payloadJson));
    }
    expect([...h.objects.keys()].sort()).toEqual(files.map((file) => file.objectKey).sort());
    // The generic Documents repository refuses these ids, so documents.read is no way around.
    const generic = new PrismaDocumentRepoAdapter(prisma);
    await expect(generic.findById(h.tenantId, rows[0]!.documentId)).resolves.toBeNull();

    const { url } = await h.images.download(ticket.id, rows[0]!.id, h.as(h.users.agentA));
    expect(url).toContain(`support-tickets/${ticket.id}/`);
    await expect(
      h.images.download(ticket.id, rows[0]!.id, h.as(h.users.other))
    ).rejects.toMatchObject({ status: 404 });
  });

  it("persists links, settings and report figures per workspace", async () => {
    const h = build();
    const { ticket } = await h.tickets.submit(
      {
        category: "HARDWARE",
        title: "Monitor flickers",
        description: "Desk 12.",
        idempotencyKey: randomUUID(),
      },
      h.as(h.users.employee)
    );
    const linked = await h.desk.link(
      ticket.id,
      { kind: "task", id: "task-1" },
      false,
      h.as(h.users.agentA)
    );
    expect(linked.links).toEqual([
      { kind: "task", id: "task-1", linkId: expect.any(String), status: "available" },
    ]);
    await expect(
      h.desk.link(ticket.id, { kind: "request", id: "request-1" }, false, h.as(h.users.agentA))
    ).rejects.toMatchObject({ status: 404 });
    expect(
      (await h.desk.link(ticket.id, { kind: "task", id: "task-1" }, true, h.as(h.users.agentA)))
        .links
    ).toEqual([]);

    await h.desk.updateSettings({ responseTargetHours: 8 }, h.as(h.users.agentA));
    expect(await h.desk.getSettings(h.as(h.users.agentA))).toEqual({ responseTargetHours: 8 });
    expect(await h.desk.getSettings(h.as(h.users.agentA, randomUUID()))).toEqual({
      responseTargetHours: 24,
    });

    const today = new Date().toISOString().slice(0, 10);
    const report = await h.desk.report({ from: today, to: today }, h.as(h.users.agentA));
    expect(report).toMatchObject({
      opened: 1,
      openNow: 1,
      unassignedNow: 1,
      awaitingWithinTarget: 1,
    });
    expect(report.openedByCategory.HARDWARE).toBe(1);
    for (const filters of [
      { status: "NEW", open: "false" },
      { overdue: "true", open: "false" },
    ]) {
      const result = await h.tickets.list({ view: "queue", ...filters }, h.as(h.users.agentA));
      expect(result.items).toEqual([]);
    }
    await h.tickets.command(
      ticket.id,
      { action: "status", status: "RESOLVED", version: 0 },
      h.as(h.users.agentA)
    );
    await h.tickets.command(
      ticket.id,
      { action: "status", status: "REOPENED", version: 1 },
      h.as(h.users.employee)
    );
    expect((await h.desk.report({ from: today, to: today }, h.as(h.users.agentA))).resolved).toBe(
      1
    );
  });

  it("rolls back links on audit failure and serializes the last available slot", async () => {
    const h = build();
    const { ticket } = await h.tickets.submit(
      {
        category: "HARDWARE",
        title: "Broken monitor",
        description: "The screen is blank.",
        idempotencyKey: randomUUID(),
      },
      h.as(h.users.employee)
    );
    const add = (n: number) =>
      h.desk.link(ticket.id, { kind: "task", id: `task-${n}` }, false, h.as(h.users.agentA));
    h.rejectLinkAudit(true);
    await expect(add(1)).rejects.toThrow("Audit unavailable");
    expect((await h.tickets.detail(ticket.id, h.as(h.users.agentA))).links).toEqual([]);
    h.rejectLinkAudit(false);
    for (let i = 1; i <= 9; i++) await add(i);
    const results = await Promise.allSettled([add(10), add(11)]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const detail = await h.tickets.detail(ticket.id, h.as(h.users.agentA));
    expect(detail.links).toHaveLength(10);
    expect(detail.history.filter((entry) => entry.type === "LINK_ADDED")).toHaveLength(10);
  });
});
