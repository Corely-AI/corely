import { randomUUID } from "node:crypto";
import {
  FINANCE_FOLLOW_UP_DUE,
  FinanceFollowUpListSchema,
  type FinanceFollowUpSettings,
} from "@corely/contracts";
import { PrismaExtKvAdapter, PrismaService, PrismaUnitOfWork } from "@corely/data";
import type { OutboxEventEnvelope } from "@corely/kernel";
import {
  ForbiddenException,
  UnauthorizedException,
  type ExecutionContext,
  type INestApplication,
} from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mock, type MockProxy } from "vitest-mock-extended";
import request from "supertest";
import { PrismaIdempotencyStorageAdapter } from "../../../shared/infrastructure/persistence/prisma-idempotency-storage.adapter";
import type { ContextAwareRequest } from "../../../shared/request-context";
import { FinanceFollowUpHandler } from "../../background/runtime/modules/outbox/finance-follow-up.handler";
import type { ClaimFinanceInboxReader } from "../../expenses/public/finance-inbox-readers";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import type { GetWorkspacePermissionsUseCase } from "../../identity/public";
import type { PublishNotificationUseCase } from "../../notifications/public";
import type { VendorBillReviewService } from "../../purchasing/payment-reconciliation.public";
import type { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import {
  FinanceFollowUpFacts,
  type FinanceFollowUpFact,
} from "../application/finance-follow-up-facts";
import { FinanceFollowUps } from "../application/finance-follow-ups";
import { FinanceFollowUpsController } from "../http/finance-follow-ups.controller";
import { ExtFinanceFollowUpStore } from "../infrastructure/ext-finance-follow-up.store";

vi.mock("../../payment-batches/public", () => ({
  PaymentBatchHandoffService: class PaymentBatchHandoffService {},
  PaymentBatchService: class PaymentBatchService {},
}));
vi.mock("../../payment-batches/public/reconciliation", () => ({
  PaymentReconciliationService: class PaymentReconciliationService {},
}));
vi.mock("../../purchasing/public", () => ({
  SUPPLIER_QUERY_PORT: "purchasing/supplier-query",
  SupplierTopUps: class SupplierTopUps {},
}));
vi.mock("../../notifications/public", () => ({
  PublishNotificationUseCase: class PublishNotificationUseCase {},
}));
vi.mock("../public/follow-ups", () => ({ FinanceFollowUps: class FinanceFollowUps {} }));
vi.mock("../../purchasing/payment-reconciliation.public", () => ({
  VendorBillReviewService: class VendorBillReviewService {},
}));
vi.mock("../application/list-finance-inbox", () => ({
  ListFinanceInbox: class ListFinanceInbox {},
}));

const database = process.env.FINANCE_FOLLOW_UP_TEST_DATABASE_URL;
const tenantId = randomUUID();
const first = randomUUID();
const second = randomUUID();
const operator = { tenantId, workspaceId: first, userId: "operator" };
const finance = { ...operator, userId: "finance" };
const outsider = { ...operator, workspaceId: second, userId: "outsider" };
const route = "/finance-inbox/follow-ups";
const header = (actor = operator) => ({
  authorization: `Bearer ${actor.userId}`,
  "x-workspace-id": actor.workspaceId,
});
const payment: FinanceFollowUpFact["reference"] = {
  kind: "BATCH",
  batchId: randomUUID(),
  source: { kind: "BILL", id: "synthetic-bill" },
  purpose: "PAYMENT",
};
const review: FinanceFollowUpFact["reference"] = {
  kind: "RECORD",
  source: "CLAIM",
  id: "synthetic-claim",
  purpose: "REVIEW",
};
const factsFor = (reference: FinanceFollowUpFact["reference"]): FinanceFollowUpFact => ({
  reference,
  label: "Synthetic evidence label",
  dueOn: "2026-03-07",
  revision: randomUUID(),
  active: true,
});
const rule = { offsetDays: 0, recipientRole: "ACCOUNTANT" as const, recipientUserId: "finance" };
const settings: FinanceFollowUpSettings = {
  version: 0,
  timeZone: "America/New_York",
  active: true,
  quietHours: { from: "22:00", until: "07:00" },
  rules: { REVIEW: rule, PAYMENT: rule, CREDIT: rule },
  channels: ["IN_APP", "EXTERNAL_DRAFT"],
  maximumAttempts: 2,
  repeatAfterHours: 24,
};

it("reports a malformed tenantless reminder to the outbox poller without attempting delivery", async () => {
  const service = mock<FinanceFollowUps>();
  const handler = new FinanceFollowUpHandler(service, mock<PublishNotificationUseCase>());
  await expect(
    handler.handle({
      id: "synthetic-event",
      tenantId: "",
      eventType: FINANCE_FOLLOW_UP_DUE,
      payload: {},
    })
  ).rejects.toThrow("Missing tenant for finance follow-up");
  expect(service.deliver).not.toHaveBeenCalled();
});

describe.skipIf(!database)(
  "Finance follow-ups with PostgreSQL and a fake notification sink",
  () => {
    let app: INestApplication;
    let prisma: PrismaService;
    let service: FinanceFollowUps;
    let ownerFacts: MockProxy<FinanceFollowUpFacts>;
    let clock: Date;
    let current: FinanceFollowUpFact;
    let canReview: boolean;
    let allowFinance: boolean;
    let financeRole: "ACCOUNTANT" | "VIEWER";
    const events: OutboxEventEnvelope[] = [];
    const notifications = vi.fn<Parameters<FinanceFollowUps["deliver"]>[2]>(async () => {});

    beforeAll(async () => {
      const target = new URL(database!);
      if (
        !["127.0.0.1", "localhost"].includes(target.hostname) ||
        target.port !== "6957" ||
        target.pathname !== "/corely_957_test"
      ) {
        throw new Error("Use the disposable local follow-up database on port 6957");
      }
      process.env.DATABASE_URL = database;
      prisma = new PrismaService();
      await prisma.$connect();
      const store = new ExtFinanceFollowUpStore(new PrismaExtKvAdapter(prisma), prisma);
      const tx = new PrismaUnitOfWork(prisma);
      ownerFacts = mock<FinanceFollowUpFacts>();
      ownerFacts.page.mockImplementation(async (ctx) => ({
        facts: ctx.workspaceId === first ? [current] : [factsFor(review)],
        nextCursor: null,
      }));
      ownerFacts.current.mockImplementation(async (ctx, _settings, reference) =>
        ctx.workspaceId === first && JSON.stringify(reference) === JSON.stringify(current.reference)
          ? current
          : undefined
      );
      const membership = mock<AuthorizeWorkspaceUseCase>();
      membership.execute.mockImplementation(async (actor) => {
        if (
          actor.tenantId !== tenantId ||
          (actor.workspaceId === first
            ? actor.userId !== "operator" && (actor.userId !== "finance" || !allowFinance)
            : actor.workspaceId !== second || actor.userId !== "outsider") ||
          (actor.manage && actor.userId !== "operator")
        ) {
          throw new ForbiddenException();
        }
        return {
          name: "Synthetic workspace",
          canManage: actor.userId === "operator",
          ...(actor.includeRole
            ? { role: actor.userId === "finance" ? financeRole : "ADMIN" }
            : {}),
        };
      });
      const permissions = mock<GetWorkspacePermissionsUseCase>();
      permissions.execute.mockResolvedValue({
        permissions: {
          allowAll: false,
          allowed: ["purchasing.read", "purchasing.write"],
          denied: [],
        },
      });
      const claims = mock<ClaimFinanceInboxReader>();
      claims.canReceiveFinanceFollowUp.mockImplementation(
        async (ctx) => ctx.userId === "finance" && canReview
      );
      service = new FinanceFollowUps(
        ownerFacts,
        store,
        membership,
        permissions,
        mock<VendorBillReviewService>(),
        claims,
        tx,
        { now: () => clock },
        { log: vi.fn(async () => {}) },
        {
          enqueue: vi.fn(async (event) => {
            events.push(event);
          }),
        },
        new PrismaIdempotencyStorageAdapter(prisma)
      );
      const module = await Test.createTestingModule({
        controllers: [FinanceFollowUpsController],
        providers: [{ provide: FinanceFollowUps, useValue: service }],
      })
        .overrideGuard(AuthGuard)
        .useValue({
          canActivate(context: ExecutionContext) {
            const req = context.switchToHttp().getRequest<ContextAwareRequest>();
            const userId = req.get("authorization")?.replace(/^Bearer /, "");
            if (!userId || !["operator", "finance", "outsider"].includes(userId)) {
              throw new UnauthorizedException();
            }
            req.user = { userId, tenantId };
            req.workspaceId = req.get("x-workspace-id");
            return true;
          },
        })
        .compile();
      app = module.createNestApplication();
      await app.init();
    });

    afterAll(async () => {
      await app?.close();
      if (prisma) {
        await prisma.extKv.deleteMany({ where: { tenantId } });
        await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
        await prisma.$disconnect();
      }
    });

    beforeEach(async () => {
      clock = new Date("2026-03-08T06:00:00.000Z");
      current = factsFor({ ...payment, batchId: randomUUID() });
      canReview = true;
      allowFinance = true;
      financeRole = "ACCOUNTANT";
      events.length = 0;
      notifications.mockClear();
      const state = await service.list({}, operator);
      await service.configure({ ...settings, version: state.settings!.version }, operator);
    });

    const setTime = (time: string) => {
      clock = new Date(time);
    };
    const action = () => ({
      reference: current.reference,
      sourceRevision: current.revision,
      version: 0,
    });
    const queued = () => events.at(-1)!;
    const deliver = (event: OutboxEventEnvelope) =>
      service.deliver(tenantId, event.payload, notifications);

    it("binds workspace access at HTTP, preserves a replay, and delays overnight reminders through a clock change", async () => {
      const http = request(app.getHttpServer());
      await http.get(route).expect(401);
      await http
        .get(route)
        .set({ ...header(outsider), "x-workspace-id": first })
        .expect(403);
      const secondList = FinanceFollowUpListSchema.parse(
        (await http.get(route).set(header(outsider)).expect(200)).body
      );
      expect(secondList.remindersActive).toBe(false);
      expect(secondList.settings).toBeNull();
      await http.put(`${route}/settings`).set(header(finance)).send(settings).expect(403);
      const cmd = { ...action(), action: "TRACK" as const };
      const headers = { ...header(), "x-idempotency-key": randomUUID() };
      const saved = await http.post(`${route}/actions`).set(headers).send(cmd).expect(201);
      expect((await http.post(`${route}/actions`).set(headers).send(cmd).expect(201)).body).toEqual(
        saved.body
      );
      expect(events).toHaveLength(1);
      expect(queued().availableAt?.toISOString()).toBe("2026-03-08T11:00:00.000Z");
      setTime("2026-03-08T11:00:00.000Z");
      const firstEvent = queued();
      await Promise.all([deliver(firstEvent), deliver(firstEvent)]);
      expect(notifications).toHaveBeenCalledTimes(1);
      expect(notifications.mock.calls[0][0]).toMatchObject({
        workspaceId: first,
        userId: "finance",
      });
      expect(JSON.stringify(notifications.mock.calls[0][0])).not.toContain(current.label);
      setTime("2026-03-09T11:00:00.000Z");
      await deliver(queued());
      expect(notifications).toHaveBeenCalledTimes(2);
      expect((await service.list({}, operator)).items[0]).toMatchObject({
        attempts: 2,
        nextReminderAt: null,
      });
      const exhausted = (await service.list({}, operator)).items[0];
      expect(exhausted.canTrack).toBe(false);
      await expect(
        service.act(
          { ...action(), version: exhausted.version, action: "TRACK" },
          randomUUID(),
          operator
        )
      ).rejects.toThrow("attempt limit");
    });

    it("stops when the workspace role changes or reminders are switched off", async () => {
      const tracked = await service.act({ ...action(), action: "TRACK" }, randomUUID(), operator);
      const beforeRoleChange = queued();
      financeRole = "VIEWER";
      setTime("2026-03-08T12:00:00.000Z");
      await deliver(beforeRoleChange);
      expect(notifications).not.toHaveBeenCalled();
      let listed = await service.list({}, operator);
      expect(listed.items[0]).toMatchObject({ state: "DUE", nextReminderAt: null, canTrack: true });

      financeRole = "ACCOUNTANT";
      await service.act(
        { ...action(), version: tracked.item.version + 1, action: "TRACK" },
        randomUUID(),
        operator
      );
      const beforeDisable = queued();
      const currentSettings = listed.settings!;
      await service.configure({ ...currentSettings, active: false }, operator);
      await deliver(beforeDisable);
      expect(notifications).not.toHaveBeenCalled();
      listed = await service.list({}, operator);
      expect(listed.items[0]).toMatchObject({
        state: "DUE",
        nextReminderAt: null,
        canTrack: false,
      });
    });

    it("stops a queued payment reminder after a partial settlement or cancellation", async () => {
      await service.act({ ...action(), action: "TRACK" }, randomUUID(), operator);
      const prior = queued();
      current = { ...current, revision: randomUUID() };
      setTime("2026-03-08T12:00:00.000Z");
      await deliver(prior);
      expect(notifications).not.toHaveBeenCalled();
      const changed = (await service.list({}, operator)).items[0];
      expect(changed).toMatchObject({ state: "DUE", nextReminderAt: null });
      await service.act(
        {
          reference: current.reference,
          sourceRevision: current.revision,
          version: changed.version,
          action: "TRACK",
        },
        randomUUID(),
        operator
      );
      current = { ...current, active: false };
      await deliver(queued());
      expect(notifications).not.toHaveBeenCalled();
      expect((await service.list({ state: "RESOLVED" }, operator)).items[0]).toMatchObject({
        state: "RESOLVED",
        history: expect.arrayContaining([expect.objectContaining({ action: "RESOLVED" })]),
      });
    });

    it("honors rescheduling, current reviewer access, and explicit external draft confirmation", async () => {
      current = factsFor({ ...review, id: randomUUID() });
      const tracked = await service.act({ ...action(), action: "TRACK" }, randomUUID(), operator);
      const prior = queued();
      const snoozed = await service.act(
        {
          ...action(),
          version: tracked.item.version,
          action: "SNOOZE",
          until: "2026-03-11",
          reason: "Synthetic review rescheduled",
        },
        randomUUID(),
        operator
      );
      expect(snoozed.item).toMatchObject({ state: "SNOOZED", snoozedUntil: "2026-03-11" });
      await deliver(prior);
      expect(notifications).not.toHaveBeenCalled();
      const http = request(app.getHttpServer());
      const draft = { ...action(), version: snoozed.item.version, action: "DRAFT_EXTERNAL" };
      await http
        .post(`${route}/actions`)
        .set({ ...header(), "x-idempotency-key": randomUUID() })
        .send(draft)
        .expect(400);
      const accepted = await http
        .post(`${route}/actions`)
        .set({ ...header(), "x-idempotency-key": randomUUID() })
        .send({ ...draft, confirmed: true })
        .expect(201);
      expect(accepted.body.draft).toContain("finance item");
      expect(accepted.body.draft).not.toContain(current.label);
      canReview = false;
      setTime("2026-03-11T13:00:00.000Z");
      await deliver(queued());
      expect(notifications).not.toHaveBeenCalled();
      expect((await service.list({}, operator)).items[0].nextReminderAt).toBeNull();
    });

    it("lists owner-readable items without write controls for an ineligible reviewer", async () => {
      current = factsFor({ ...review, id: randomUUID() });
      canReview = false;
      const http = request(app.getHttpServer());
      const list = FinanceFollowUpListSchema.parse(
        (await http.get(route).set(header(finance)).expect(200)).body
      );
      expect(list.items).toMatchObject([{ canAct: false, canTrack: false }]);
      await http
        .post(`${route}/actions`)
        .set({ ...header(finance), "x-idempotency-key": randomUUID() })
        .send({ ...action(), action: "DISMISS", reason: "Synthetic permission check" })
        .expect(403);
      canReview = true;
      expect((await service.list({}, finance)).items).toMatchObject([
        { canAct: true, canTrack: true },
      ]);
    });

    it("fills filtered results across owner pages while bounding continuation work", async () => {
      await service.act(
        {
          ...action(),
          action: "SNOOZE",
          until: "2026-03-11",
          reason: "Synthetic reschedule",
        },
        randomUUID(),
        operator
      );
      ownerFacts.page
        .mockResolvedValueOnce({ facts: [], nextCursor: "owner-next" })
        .mockResolvedValueOnce({ facts: [current], nextCursor: null });
      await expect(service.list({ state: "SNOOZED" }, operator)).resolves.toMatchObject({
        items: [{ reference: current.reference, state: "SNOOZED" }],
        nextCursor: null,
      });

      ownerFacts.page.mockClear();
      for (let page = 1; page <= 4; page++) {
        ownerFacts.page.mockResolvedValueOnce({ facts: [], nextCursor: `owner-${page}` });
      }
      await expect(service.list({ state: "SNOOZED" }, operator)).resolves.toMatchObject({
        items: [],
        nextCursor: "owner-4",
      });
      expect(ownerFacts.page).toHaveBeenCalledTimes(4);
      ownerFacts.page.mockResolvedValueOnce({ facts: [current], nextCursor: null });
      await expect(
        service.list({ state: "SNOOZED", cursor: "owner-4" }, operator)
      ).resolves.toMatchObject({
        items: [{ reference: current.reference, state: "SNOOZED" }],
        nextCursor: null,
      });
    });
  }
);
