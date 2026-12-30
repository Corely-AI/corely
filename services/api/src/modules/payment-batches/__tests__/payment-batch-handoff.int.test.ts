import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  PrismaExtKvAdapter,
  PrismaService,
  PrismaUnitOfWork,
  WorkflowDefinitionRepository,
} from "@corely/data";
import { ConflictError, ForbiddenError } from "@corely/kernel";
import { ForbiddenException } from "@nestjs/common";
import {
  NOTIFICATION_EVENTS,
  PAYMENT_BATCH_HANDOFF_DELIVERED,
  type PaymentBatchDetail,
  type PaymentBatchHandoffSettings,
} from "@corely/contracts";
import { ApprovalPolicyService, PaymentBatchApprovalRecords } from "../../approvals/public";
import { PrismaApprovalPolicyRepository } from "../../approvals/infrastructure/repositories/prisma-approval-policy-repository";
import type { PaymentBatchHandoffService } from "../application/payment-batch-handoff.service";
import { PaymentBatchHandoffStore } from "../infrastructure/payment-batch-handoff.store";

vi.setConfig({ hookTimeout: 120_000, testTimeout: 60_000 });

const database = process.env.PAYMENT_HANDOFF_TEST_DATABASE_URL;
const tenantId = randomUUID();
const workspaceId = randomUUID();
const buyer = { tenantId, workspaceId, userId: "synthetic-buyer" };
const manager = { ...buyer, userId: "synthetic-manager" };
const reviewer = { ...buyer, userId: "synthetic-reviewer" };
const stranger = { ...buyer, workspaceId: randomUUID(), userId: "synthetic-stranger" };
const defaults = {
  reviewerId: buyer.userId,
  alternateId: reviewer.userId,
  senderIds: [buyer.userId],
  recipients: ["finance@example.invalid"],
  language: "en",
  template: "SUMMARY",
  sendingEnabled: true,
  requireOriginals: true,
} satisfies PaymentBatchHandoffSettings;

function batch(): PaymentBatchDetail {
  const id = randomUUID();
  const source = { kind: "BILL" as const, id: randomUUID() };
  const date = new Date().toISOString();
  return {
    manifest: {
      id,
      version: 1,
      status: "DRAFT",
      sourceKinds: ["BILL"],
      createdBy: buyer.userId,
      createdAt: date,
      updatedAt: date,
      cancellation: null,
      lines: [{ source, revision: "a".repeat(64) }],
    },
    lines: [
      {
        source,
        revision: "a".repeat(64),
        payee: "Synthetic Supplier",
        documentRef: "INV-1",
        amountMinor: 12000,
        scale: 0,
        currency: "VND",
        dueDate: null,
        state: "READY",
        holdReason: null,
        spendReasons: [],
      },
    ],
    subtotals: [{ amountMinor: 12000, scale: 0, currency: "VND" }],
    availableSources: ["BILL"],
  };
}

describe.skipIf(!database)("payment request approval and handoff on disposable PostgreSQL", () => {
  let prisma: PrismaService;
  let HandoffService: typeof PaymentBatchHandoffService;
  let store: PaymentBatchHandoffStore;
  let uow: PrismaUnitOfWork;

  beforeAll(async () => {
    const url = new URL(database!);
    if (!["127.0.0.1", "localhost"].includes(url.hostname) || url.pathname !== "/corely_952_test") {
      throw new Error("Use the disposable local corely_952_test database");
    }
    process.env.DATABASE_URL = database;
    HandoffService = (await import("../application/payment-batch-handoff.service"))
      .PaymentBatchHandoffService;
    prisma = new PrismaService();
    await prisma.$connect();
    store = new PaymentBatchHandoffStore(new PrismaExtKvAdapter(prisma), prisma);
    uow = new PrismaUnitOfWork(prisma);
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.extKv.deleteMany({ where: { tenantId } });
      await prisma.workflowDefinition.deleteMany({ where: { tenantId } });
      await prisma.$disconnect();
    }
  });

  function fixture() {
    const current = batch();
    const id = current.manifest.id;
    const get = vi.fn(async (_id: string, context: { workspaceId?: string | null }) => {
      if (context.workspaceId !== workspaceId || _id !== id)
        throw new ForbiddenError("Wrong workspace");
      return current;
    });
    const requireCurrent = vi.fn(
      async (batchId: string, version: number, context: { workspaceId?: string | null }) => {
        if (current.manifest.version !== version) throw new ConflictError("Stale source revision");
        return get(batchId, context);
      }
    );
    const execute = vi.fn(
      async (context: { userId: string; workspaceId: string; manage?: boolean }) => {
        if (
          context.workspaceId === stranger.workspaceId ||
          (context.manage && context.userId !== manager.userId)
        )
          throw new ForbiddenException("Forbidden");
        return {
          slug: "synthetic-workspace",
          name: "Synthetic workspace",
          canManage: context.userId === manager.userId,
        };
      }
    );
    const find = vi.fn(async () => new Map([[current.lines[0].source.id, "synthetic-digest"]]));
    const audit = { log: vi.fn(async () => {}) };
    const outbox = {
      enqueue: vi.fn<ConstructorParameters<typeof PaymentBatchHandoffService>[8]["enqueue"]>(
        async () => {}
      ),
    };
    const dispatcher = new HandoffService(
      { get, requireCurrent },
      store,
      { execute },
      { find },
      { hasOriginal: async () => true },
      { WEB_BASE_URL: "https://example.invalid", RESEND_API_KEY: "synthetic" },
      uow,
      audit,
      outbox,
      new ApprovalPolicyService(
        new PrismaApprovalPolicyRepository(new WorkflowDefinitionRepository(prisma))
      ),
      new PaymentBatchApprovalRecords(new PrismaExtKvAdapter(prisma))
    );
    return { current, id, dispatcher, find, outbox, audit };
  }

  async function submit(dispatcher: PaymentBatchHandoffService, id: string, version: number) {
    const { review } = await dispatcher.decide(buyer, id, { action: "SUBMIT", version });
    if (!review) {
      throw new Error("Review fixture was not created");
    }
    return review.id;
  }

  it("revalidates approval, preview recipients, and required evidence and delivers a confirmed version once", async () => {
    const { dispatcher, current, id, find, outbox, audit } = fixture();
    await expect(dispatcher.configure(buyer, defaults)).rejects.toBeInstanceOf(ForbiddenException);
    await dispatcher.configure(manager, defaults);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: "Workspace",
        entityId: workspaceId,
        action: "finance.payment-batch.handoff.settings.updated",
      }),
      expect.anything()
    );
    await expect(dispatcher.view(stranger, id)).rejects.toBeInstanceOf(ForbiddenError);
    const oldReviewId = await submit(dispatcher, id, 1);
    await expect(
      dispatcher.decide(buyer, id, { action: "APPROVE", version: 1, reviewId: oldReviewId })
    ).rejects.toBeInstanceOf(ForbiddenError);
    await dispatcher.decide(reviewer, id, {
      action: "RETURN",
      version: 1,
      reviewId: oldReviewId,
      reason: "Check the available evidence",
    });
    const reviewId = await submit(dispatcher, id, 1);
    const approval = { action: "APPROVE", version: 1, reviewId } as const;
    await expect(
      dispatcher.decide(reviewer, id, { ...approval, reviewId: oldReviewId })
    ).rejects.toBeInstanceOf(ConflictError);
    await dispatcher.decide(reviewer, id, approval);
    const original = await dispatcher.preview(buyer, id, 1);
    expect(original.body).toContain("VND 12000");
    expect(original.body).not.toContain("Synthetic Supplier");
    await expect(dispatcher.preview(reviewer, id, 1)).rejects.toBeInstanceOf(ForbiddenError);
    await dispatcher.configure(manager, { ...defaults, recipients: ["updated@example.invalid"] });
    await expect(dispatcher.send(buyer, id, 1, original.revision, "stale")).rejects.toBeInstanceOf(
      ConflictError
    );
    find.mockResolvedValueOnce(new Map());
    expect((await dispatcher.preview(buyer, id, 1)).canSend).toBe(false);
    current.manifest.version = 2;
    await expect(dispatcher.preview(buyer, id, 1)).rejects.toBeInstanceOf(ConflictError);
    current.manifest.version = 1;
    const preview = await dispatcher.preview(buyer, id, 1);
    const [queued, replay] = await Promise.all([
      dispatcher.send(buyer, id, 1, preview.revision, "same"),
      dispatcher.send(buyer, id, 1, preview.revision, "same"),
    ]);
    expect(queued.id).toBe(replay.id);
    current.lines[0].holdReason = "SOURCE_UNAVAILABLE";
    await expect(dispatcher.send(buyer, id, 1, preview.revision, "same")).rejects.toBeInstanceOf(
      ForbiddenError
    );
    current.lines[0].holdReason = null;
    const mail = {
      sendEmail: vi.fn(async () => ({ provider: "fake", providerMessageId: "fake" })),
    };
    await Promise.all([
      dispatcher.dispatch(buyer, id, 1, queued.id, mail),
      dispatcher.dispatch(buyer, id, 1, queued.id, mail),
    ]);
    expect(mail.sendEmail).toHaveBeenCalledTimes(1);
    expect(mail.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: ["updated@example.invalid"], idempotencyKey: queued.id })
    );
    expect((await dispatcher.view(buyer, id)).delivery?.status).toBe("DELIVERED");
    expect(await dispatcher.read(id, 1, buyer)).toEqual({
      review: { status: "APPROVED" },
      delivery: { status: "DELIVERED", deliveredAt: expect.any(String) },
    });
    expect(await dispatcher.read(id, 1, stranger)).toBeNull();
    await expect(dispatcher.read(id, 1, {})).rejects.toThrow("Workspace access denied");
    expect(outbox.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: PAYMENT_BATCH_HANDOFF_DELIVERED,
        payload: expect.objectContaining({
          workspaceId,
          batchId: id,
          version: 1,
          deliveryId: queued.id,
        }),
      }),
      expect.anything()
    );
    expect(current.manifest.status).toBe("DRAFT");
  });

  it("notifies Finance in Corely with email disabled and keeps rejected versions closed", async () => {
    const { dispatcher, current, id, outbox } = fixture();
    await dispatcher.configure(manager, { ...defaults, recipients: [], sendingEnabled: false });
    const rejectedReviewId = await submit(dispatcher, id, 1);
    await dispatcher.decide(reviewer, id, {
      action: "REJECT",
      version: 1,
      reviewId: rejectedReviewId,
      reason: "Replace the disputed source",
    });
    await expect(
      dispatcher.decide(buyer, id, { action: "SUBMIT", version: 1 })
    ).rejects.toBeInstanceOf(ConflictError);
    expect(outbox.enqueue).not.toHaveBeenCalled();
    current.manifest.version = 2;
    const reviewId = await submit(dispatcher, id, 2);
    const approval = { action: "APPROVE", version: 2, reviewId } as const;
    await dispatcher.decide(reviewer, id, approval);
    await dispatcher.decide(reviewer, id, approval);
    const preview = await dispatcher.preview(buyer, id, 2);
    expect(preview).toMatchObject({ recipients: [], canSend: false });
    expect((await dispatcher.view(buyer, id, 2)).review?.status).toBe("APPROVED");
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: NOTIFICATION_EVENTS.INTENT,
        payload: expect.objectContaining({
          recipientUserIds: [buyer.userId],
          resource: expect.objectContaining({
            url: `/finance/payment-batches/${id}/handoff?version=2`,
          }),
        }),
      }),
      expect.anything()
    );
  });

  it("prevents resend after a timeout and reconciles a stranded dispatch without external I/O", async () => {
    const { dispatcher, id } = fixture();
    await dispatcher.configure(manager, defaults);
    const reviewId = await submit(dispatcher, id, 1);
    await dispatcher.decide(reviewer, id, { action: "APPROVE", version: 1, reviewId });
    let preview = await dispatcher.preview(buyer, id, 1);
    const queued = await dispatcher.send(buyer, id, 1, preview.revision, "one");
    const mail = {
      sendEmail: vi.fn(async () => {
        throw new Error("Synthetic provider timeout");
      }),
    };
    await dispatcher.dispatch(buyer, id, 1, queued.id, mail);
    await dispatcher.dispatch(buyer, id, 1, queued.id, mail);
    expect(mail.sendEmail).toHaveBeenCalledTimes(1);
    expect((await dispatcher.view(buyer, id)).delivery?.status).toBe("UNCERTAIN");
    preview = await dispatcher.preview(buyer, id, 1);
    await expect(dispatcher.send(buyer, id, 1, preview.revision, "new")).rejects.toBeInstanceOf(
      ConflictError
    );
    const attempt = await store.attempt(buyer, id, 1);
    if (!attempt) throw new Error("Fixture delivery missing");
    await uow.withinTransaction((tx) =>
      store.saveAttempt(
        buyer,
        id,
        {
          ...attempt,
          dispatchStartedAt: new Date(0).toISOString(),
          status: "DISPATCHING",
        },
        tx
      )
    );
    await dispatcher.dispatch(buyer, id, 1, queued.id, mail);
    expect((await dispatcher.view(buyer, id)).delivery?.status).toBe("UNCERTAIN");
    expect(mail.sendEmail).toHaveBeenCalledTimes(1);
  });
});
