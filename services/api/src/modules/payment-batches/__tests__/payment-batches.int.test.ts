import { randomUUID } from "node:crypto";
import { PrismaExtKvAdapter, PrismaService, PrismaUnitOfWork } from "@corely/data";
import { ConflictError, ForbiddenError, NotFoundError } from "@corely/kernel";
import {
  ForbiddenException,
  UnauthorizedException,
  type ExecutionContext,
  type INestApplication,
} from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PaymentBatchLine, PaymentBatchSource } from "@corely/contracts";
import { PrismaIdempotencyStorageAdapter } from "../../../shared/infrastructure/persistence/prisma-idempotency-storage.adapter";
import type {
  PaymentBatchActor,
  PaymentSourceLine,
  PaymentSourceReader,
} from "../../../shared/payment-batches/payment-source";
import { PaymentBatchService } from "../application/payment-batch.service";
import type { ContextAwareRequest } from "../../../shared/request-context";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import { PaymentBatchController } from "../adapters/http/payment-batch.controller";
import { paymentBatchSubtotals } from "../domain/payment-batch";
import { ExtPaymentBatchStore } from "../infrastructure/ext-payment-batch.store";
import { SpendSafetyService } from "../../spend-safety/public";
import { ExtSpendClearanceStore } from "../../spend-safety/infrastructure/ext-spend-clearance.store";
import type { SpendSourceReader } from "../../../shared/spend-safety/facts";

const database = process.env.PAYMENT_BATCH_TEST_DATABASE_URL;
const tenantId = randomUUID();
const actor = { tenantId, workspaceId: randomUUID(), userId: "operator" };
const outside = { ...actor, workspaceId: randomUUID() };
const reviewer = { ...actor, userId: "bookkeeper" };
const buyer = { ...actor, userId: "buyer" };

describe.skipIf(!database)("payment batch reservations in disposable PostgreSQL", () => {
  let prisma: PrismaService;
  let unitOfWork: PrismaUnitOfWork;
  let service: PaymentBatchService;
  let store: ExtPaymentBatchStore;
  let httpApp: INestApplication;
  const audit = { log: vi.fn(async () => {}) };
  const outbox = { enqueue: vi.fn(async () => {}) };
  const facts = new Map<string, PaymentSourceLine>();
  const holds = new Set<string>();
  const unavailable = new Set<PaymentBatchSource["kind"]>();

  const rowKey = (
    scope: Pick<PaymentBatchActor, "tenantId" | "workspaceId">,
    source: PaymentBatchSource
  ) => `${scope.tenantId}/${scope.workspaceId}/${source.kind}/${source.id}`;

  function reader(kind: PaymentBatchSource["kind"]): PaymentSourceReader {
    return {
      async canAccess(scope) {
        return (
          !unavailable.has(kind) &&
          (scope.userId === "operator" ||
            (scope.userId === "buyer" && kind === "BILL") ||
            (scope.userId === "bookkeeper" && kind === "CLAIM"))
        );
      },
      async list(scope) {
        const prefix = rowKey(scope, { kind, id: "" });
        return {
          lines: [...facts.entries()]
            .filter(([key]) => key.startsWith(prefix))
            .map(([, line]) => line),
          nextCursor: null,
        };
      },
      async find(scope, id) {
        return facts.get(rowKey(scope, { kind, id })) ?? null;
      },
      async lock() {},
    };
  }

  function storeLine(
    kind: PaymentBatchSource["kind"],
    values: Partial<PaymentSourceLine> = {},
    scope = actor
  ) {
    const source = { kind, id: randomUUID() };
    const line: PaymentSourceLine = {
      source,
      payee: kind === "CLAIM" ? "Synthetic employee" : "Synthetic merchant",
      documentRef: source.id,
      dueDate: "2026-12-30",
      amountMinor: 12500,
      scale: 2,
      currency: "EUR",
      ownerRevision: "approved-v1",
      issue: null,
      ...values,
    };
    facts.set(rowKey(scope, source), line);
    return source;
  }

  async function select(sources: PaymentBatchSource[], scope = actor) {
    const preview = await service.preview(sources, undefined, scope);
    return preview.lines.map(({ source, revision }) => ({ source, revision: revision! }));
  }

  beforeAll(async () => {
    const target = new URL(database!);
    if (
      !["127.0.0.1", "localhost"].includes(target.hostname) ||
      target.pathname !== "/corely_951_test"
    ) {
      throw new Error("Use a disposable local corely_951_test database");
    }
    process.env.DATABASE_URL = database;
    prisma = new PrismaService();
    await prisma.$connect();
    unitOfWork = new PrismaUnitOfWork(prisma);
    store = new ExtPaymentBatchStore(new PrismaExtKvAdapter(prisma), prisma);
    const spendReader = (kind: PaymentBatchSource["kind"]): SpendSourceReader => ({
      async find(scope, id) {
        const source = { kind, id };
        const line = facts.get(rowKey(scope, source));
        return line
          ? {
              source,
              basis: line.ownerRevision,
              partyId: null,
              partyName: line.payee,
              invoiceNumber: line.documentRef,
              date: line.dueDate,
              currency: line.currency,
              amount: line.amountMinor,
              scale: line.scale,
              hashes: [],
              reasons: holds.has(id) ? ["POSSIBLE_DUPLICATE"] : [],
            }
          : null;
      },
      async candidates() {
        return [];
      },
    });
    const safety = new SpendSafetyService(
      {
        BILL: spendReader("BILL"),
        CLAIM: spendReader("CLAIM"),
        RECEIPT: { find: async () => null, candidates: async () => [] },
      },
      new ExtSpendClearanceStore(new PrismaExtKvAdapter(prisma), prisma),
      audit
    );
    service = new PaymentBatchService(
      store,
      safety,
      {
        BILL: reader("BILL"),
        CLAIM: reader("CLAIM"),
      },
      unitOfWork,
      new PrismaIdempotencyStorageAdapter(prisma),
      { now: () => new Date() },
      audit,
      outbox
    );
    const module = await Test.createTestingModule({
      controllers: [PaymentBatchController],
      providers: [
        { provide: PaymentBatchService, useValue: service },
        {
          provide: AuthorizeWorkspaceUseCase,
          useValue: {
            async execute(scope: { tenantId: string; workspaceId: string }) {
              if (
                scope.tenantId !== tenantId ||
                ![actor.workspaceId, outside.workspaceId].includes(scope.workspaceId)
              ) {
                throw new ForbiddenException();
              }
            },
          },
        },
      ],
    })
      .overrideGuard(AuthGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const req = context.switchToHttp().getRequest<ContextAwareRequest>();
          const userId = req.get("authorization")?.replace(/^Bearer /, "");
          if (!userId || !["operator", "buyer", "bookkeeper"].includes(userId)) {
            throw new UnauthorizedException();
          }
          req.user = { userId, tenantId };
          return true;
        },
      })
      .compile();
    httpApp = module.createNestApplication();
    await httpApp.init();
  });

  afterAll(async () => {
    await httpApp?.close();
    if (prisma) {
      await prisma.extKv.deleteMany({ where: { tenantId } });
      await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
      await prisma.$disconnect();
    }
  });

  it("allows exactly one competing reservation and safely replays the winning save", async () => {
    const source = storeLine("BILL");
    const selection = await select([source]);
    const keys = [randomUUID(), randomUUID()];
    const result = await Promise.allSettled(
      keys.map((key) => service.create(selection, key, actor))
    );
    const winner = result.findIndex(({ status }) => status === "fulfilled");
    expect(result.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(result.find(({ status }) => status === "rejected")).toMatchObject({
      reason: expect.any(ConflictError),
    });
    expect(await service.create(selection, keys[winner], actor)).toEqual(
      (result[winner] as PromiseFulfilledResult<unknown>).value
    );
    expect(audit.log).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
  });

  it("keeps authenticated workspace, permissions, and replay checks at the HTTP boundary", async () => {
    const source = storeLine("CLAIM");
    const client = request(httpApp.getHttpServer());
    const route = "/finance/payment-batches";
    const lines = await select([source]);
    const key = randomUUID();
    const headers = {
      authorization: "Bearer operator",
      "x-workspace-id": actor.workspaceId,
      "x-tenant-id": "untrusted-header",
      "x-idempotency-key": key,
    };
    await client.get(route).set({ "x-workspace-id": actor.workspaceId }).expect(401);
    await client
      .post(route)
      .set({ ...headers, authorization: "Bearer buyer" })
      .send({ lines })
      .expect(403);
    const first = await client.post(route).set(headers).send({ lines }).expect(201);
    const replay = await client.post(route).set(headers).send({ lines }).expect(201);
    expect(replay.body).toEqual(first.body);
    expect(first.headers["cache-control"]).toContain("no-store");
    const live = facts.get(rowKey(actor, source))!;
    facts.set(rowKey(actor, source), {
      ...live,
      ownerRevision: "partially-paid-v2",
      amountMinor: 5000,
    });
    const refreshedReplay = await client.post(route).set(headers).send({ lines }).expect(201);
    expect(refreshedReplay.body.manifest).toEqual(first.body.manifest);
    expect(refreshedReplay.body.lines[0]).toMatchObject({ state: "STALE", amountMinor: 5000 });
    expect(refreshedReplay.body.subtotals).toEqual([]);
    try {
      unavailable.add("CLAIM");
      await client.post(route).set(headers).send({ lines }).expect(403);
    } finally {
      unavailable.delete("CLAIM");
    }
    await client
      .get(`${route}/${first.body.manifest.id}`)
      .set({ ...headers, "x-workspace-id": outside.workspaceId })
      .expect(404);
  });

  it("fills a safe mixed batch without exposing it through an independent app or workspace", async () => {
    const bill = storeLine("BILL");
    const claim = storeLine("CLAIM", { amountMinor: 2100, scale: 0, currency: "JPY" });
    const exception = storeLine("BILL");
    const beforeHold = await select([bill, claim, exception]);
    holds.add(exception.id);
    await expect(service.create(beforeHold, randomUUID(), actor)).rejects.toBeInstanceOf(
      ConflictError
    );
    const preview = await service.preview([bill, claim, exception], undefined, actor);
    expect(preview.lines.map(({ state }) => state)).toEqual(["READY", "READY", "HELD"]);
    expect(preview.subtotals).toEqual([
      { currency: "EUR", scale: 2, amountMinor: 12500 },
      { currency: "JPY", scale: 0, amountMinor: 2100 },
    ]);
    const batch = await service.create(await select([bill, claim]), randomUUID(), actor);
    await expect(service.get(batch.manifest.id, buyer)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.get(batch.manifest.id, reviewer)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.get(batch.manifest.id, outside)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.preview([claim], undefined, buyer)).rejects.toBeInstanceOf(ForbiddenError);
    expect(
      (await service.history(undefined, reviewer)).items.some(({ id }) => id === batch.manifest.id)
    ).toBe(false);
    const remaining = await service.update(
      batch.manifest.id,
      batch.manifest.version,
      batch.manifest.lines.filter(({ source }) => source.kind === "CLAIM"),
      randomUUID(),
      actor
    );
    expect(remaining.manifest.sourceKinds).toEqual(["CLAIM"]);
    await expect(service.get(batch.manifest.id, buyer)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.get(batch.manifest.id, reviewer)).resolves.toMatchObject({
      manifest: { sourceKinds: ["CLAIM"] },
    });
    expect((await service.history(undefined, reviewer)).items).toContainEqual(
      expect.objectContaining({ id: batch.manifest.id, lineCount: 1 })
    );
    await expect(store.reservation(actor, bill)).resolves.toBeNull();
    const claimOnly = storeLine("CLAIM");
    await expect(
      service.create(await select([claimOnly], reviewer), randomUUID(), reviewer)
    ).resolves.toMatchObject({ manifest: { sourceKinds: ["CLAIM"] } });
  });

  it("rejects a future manifest version even when a racing edit commits that version", async () => {
    const source = storeLine("BILL");
    const { manifest } = await service.create(await select([source]), randomUUID(), actor);
    const originalFind = store.find.bind(store);
    const race = (next: number) =>
      vi.spyOn(store, "find").mockImplementationOnce(async (...args) => {
        const observed = await originalFind(...args);
        await unitOfWork.withinTransaction((tx) =>
          store.save(actor, { ...manifest, version: next }, tx)
        );
        return observed;
      });

    const handoffRead = race(manifest.version + 1);
    await expect(
      unitOfWork.withinTransaction((tx) =>
        service.requireCurrent(manifest.id, manifest.version + 1, actor, tx)
      )
    ).rejects.toBeInstanceOf(ConflictError);
    handoffRead.mockRestore();

    const editRead = race(manifest.version + 2);
    await expect(
      service.reopen(manifest.id, manifest.version + 2, randomUUID(), actor)
    ).rejects.toBeInstanceOf(ConflictError);
    editRead.mockRestore();
    await expect(service.get(manifest.id, actor)).resolves.toMatchObject({
      manifest: { version: manifest.version + 2 },
    });
  });

  it("preserves the source revision on a payment correction and releases lines on explicit removal", async () => {
    const bill = storeLine("BILL");
    const lines = await select([bill]);
    const draft = await service.create(lines, randomUUID(), actor);

    facts.set(rowKey(actor, bill), {
      ...facts.get(rowKey(actor, bill))!,
      ownerRevision: "partially-paid-v2",
      amountMinor: 5000,
    });
    const changed = await service.get(draft.manifest.id, actor);
    expect(changed.manifest.lines).toEqual(lines);
    expect(changed.lines[0]).toMatchObject({ state: "STALE", amountMinor: 5000 });
    expect(changed.subtotals).toEqual([]);
    await expect(
      unitOfWork.withinTransaction((tx) =>
        service.requireCurrent(draft.manifest.id, draft.manifest.version, actor, tx)
      )
    ).rejects.toBeInstanceOf(ConflictError);

    const refreshed = await service.preview([bill], draft.manifest.id, actor);
    const updatedRevision = [{ source: bill, revision: refreshed.lines[0].revision! }];
    await expect(
      service.update(
        draft.manifest.id,
        draft.manifest.version,
        updatedRevision,
        randomUUID(),
        actor
      )
    ).rejects.toBeInstanceOf(ConflictError);
    const reopened = await service.reopen(
      draft.manifest.id,
      draft.manifest.version,
      randomUUID(),
      actor
    );
    await service.update(draft.manifest.id, reopened.manifest.version, [], randomUUID(), actor);
    const corrected = await service.create(await select([bill]), randomUUID(), actor);
    expect(corrected.subtotals).toEqual([{ amountMinor: 5000, scale: 2, currency: "EUR" }]);
    const cancelled = await service.cancel(
      corrected.manifest.id,
      {
        version: corrected.manifest.version,
        reason: "Synthetic cancellation",
      },
      randomUUID(),
      actor
    );
    expect(cancelled.manifest.status).toBe("CANCELLED");
    await expect(service.create(await select([bill]), randomUUID(), actor)).resolves.toMatchObject({
      manifest: { status: "DRAFT" },
    });
  });
});

describe("payment subtotals", () => {
  it("groups a currency with legacy and native scales without rounding or mixing currencies", () => {
    const line: PaymentBatchLine = {
      source: { kind: "BILL", id: "example" },
      revision: null,
      payee: null,
      documentRef: null,
      dueDate: null,
      amountMinor: 12345,
      currency: "VND",
      scale: 2,
      state: "READY",
      holdReason: null,
      spendReasons: [],
    };
    expect(
      paymentBatchSubtotals([
        line,
        { ...line, amountMinor: 2000, scale: 0 },
        { ...line, currency: "KWD", scale: 3 },
        { ...line, state: "STALE", amountMinor: 999 },
      ])
    ).toEqual([
      { currency: "KWD", amountMinor: 12345, scale: 3 },
      { currency: "VND", amountMinor: 212345, scale: 2 },
    ]);
  });
});
