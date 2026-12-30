import { describe, expect, it, vi } from "vitest";
import {
  PurchaseOrderScheduleSettingsSchema,
  type PurchaseOrderScheduleSettings,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import {
  GENERATE_RECURRING_PURCHASE_ORDER,
  REMIND_RECURRING_PURCHASE_ORDER,
  RecurringOrderEventSchema,
  RecurringOrderReminderEventSchema,
  RecurringPurchaseOrders,
} from "../application/recurring-purchase-orders";
import type {
  PurchaseScheduleScope,
  RecurringOrderPeriod,
  RecurringOrderOrigin,
  RecurringOrderRecord,
} from "../application/ports/recurring-purchase-order-store.port";
import { nextOrderPeriod, orderScheduleRunAt } from "../domain/purchase-order-recurrence";
import { compareRecurringInvoiceLines } from "../domain/recurring-invoice-comparison";

const scheduleSettings: PurchaseOrderScheduleSettings = {
  name: "Synthetic recurring services",
  supplierPartyId: "supplier-one",
  startDate: "2026-01-31",
  endDate: null,
  frequency: "MONTHLY",
  timeZone: "America/New_York",
  dueDays: 2,
  currency: "CAD",
  priceToleranceMinor: 5,
  lines: [
    { description: "Variable services", quantity: 1, expectedUnitPriceMinor: null },
    { description: "Included services", quantity: 1, expectedUnitPriceMinor: 0 },
  ],
  reminder: { limit: 2, intervalDays: 3, confirmedRecipient: "supplier@example.test" },
};
const firstActor = { tenantId: "tenant", workspaceId: "workspace-one", userId: "buyer" };
const secondActor = { ...firstActor, workspaceId: "workspace-two" };
const commandId = "10000000-0000-4000-8000-000000000001";
const controlId = "10000000-0000-4000-8000-000000000002";

function harness() {
  const records = new Map<string, RecurringOrderRecord>();
  const periods = new Map<string, RecurringOrderPeriod>();
  const origins = new Map<string, RecurringOrderOrigin>();
  const key = (scope: PurchaseScheduleScope, id: string) =>
    `${scope.tenantId}/${scope.workspaceId}/${id}`;
  const create =
    vi.fn<ConstructorParameters<typeof RecurringPurchaseOrders>[0]["orders"]["create"]>();
  const enqueue =
    vi.fn<ConstructorParameters<typeof RecurringPurchaseOrders>[0]["outbox"]["enqueue"]>();
  const deliverScheduledReminder =
    vi.fn<
      ConstructorParameters<
        typeof RecurringPurchaseOrders
      >[0]["requests"]["deliverScheduledReminder"]
    >();
  deliverScheduledReminder.mockResolvedValue("SENT");
  const canRun = vi.fn().mockResolvedValue(true);
  let currentTime = new Date("2026-01-30T16:00:00Z");
  let pending = Promise.resolve();
  const useCase = new RecurringPurchaseOrders({
    store: {
      lock: async () => {},
      getOrigin: async (scope, id) => origins.get(key(scope, id)) ?? null,
      setOrigin: async (scope, id, origin) => {
        origins.set(key(scope, id), origin);
      },
      get: async (scope, id) => records.get(key(scope, id)) ?? null,
      list: async (scope) =>
        [...records.entries()]
          .filter(([id]) => id.startsWith(`${key(scope, "")}`))
          .map(([, row]) => row),
      save: async (scope, row) => {
        records.set(key(scope, row.id), row);
      },
      getPeriod: async (scope, id, date) => periods.get(key(scope, `${id}/${date}`)) ?? null,
      savePeriod: async (scope, id, date, period) => {
        periods.set(key(scope, `${id}/${date}`), period);
      },
    },
    orders: { create },
    suppliers: {
      getSupplierById: async () => ({
        id: scheduleSettings.supplierPartyId,
        tenantId: "tenant",
        displayName: "Synthetic supplier",
        kind: "ORGANIZATION",
        roles: ["SUPPLIER"],
        archivedAt: null,
        lifecycleStatus: "ACTIVE",
        notes: null,
        vatId: null,
        tags: [],
        createdAt: currentTime.toISOString(),
        updatedAt: currentTime.toISOString(),
      }),
      listSuppliers: async () => ({ suppliers: [] }),
    },
    requests: {
      scheduleRecipient: vi.fn().mockResolvedValue("supplier@example.test"),
      deliverScheduledReminder,
    },
    canRun,
    clock: { now: () => currentTime },
    unitOfWork: {
      withinTransaction: <T>(run: (tx: TransactionContext) => Promise<T>) => {
        const result = pending.then(() => run({} as TransactionContext));
        pending = result.then(
          () => undefined,
          () => undefined
        );
        return result;
      },
    },
    outbox: { enqueue },
    audit: { log: vi.fn() },
  });
  const queued = (type: string) =>
    enqueue.mock.calls.map(([event]) => event).filter((event) => event.eventType === type);
  return {
    useCase,
    create,
    canRun,
    deliverScheduledReminder,
    queued,
    seedRecord: (scope: PurchaseScheduleScope, record: RecurringOrderRecord) => {
      records.set(key(scope, record.id), record);
    },
    setTime: (value: string) => {
      currentTime = new Date(value);
    },
  };
}

describe("recurring purchase orders", () => {
  it("uses the original monthly anchor and resolves local noon across daylight saving", () => {
    expect(nextOrderPeriod(scheduleSettings, "2026-02-01")).toBe("2026-02-28");
    expect(nextOrderPeriod(scheduleSettings, "2026-03-01")).toBe("2026-03-31");
    expect(
      nextOrderPeriod({ ...scheduleSettings, endDate: "2026-03-01" }, "2026-03-02")
    ).toBeNull();
    expect(orderScheduleRunAt("2026-02-28", scheduleSettings.timeZone).toISOString()).toBe(
      "2026-02-28T17:00:00.000Z"
    );
    expect(orderScheduleRunAt("2026-03-31", scheduleSettings.timeZone).toISOString()).toBe(
      "2026-03-31T16:00:00.000Z"
    );
  });

  it("validates integer quantities and keeps the original early civil year", () => {
    expect(
      PurchaseOrderScheduleSettingsSchema.safeParse({
        ...scheduleSettings,
        lines: [{ ...scheduleSettings.lines[0], quantity: 1.5 }],
      }).success
    ).toBe(false);
    expect(nextOrderPeriod({ ...scheduleSettings, startDate: "0096-01-31" }, "0096-02-01")).toBe(
      "0096-02-29"
    );
  });

  it("ends generation after the final period", async () => {
    const { useCase, create, queued, deliverScheduledReminder, setTime } = harness();
    await useCase.save(firstActor, null, {
      settings: { ...scheduleSettings, endDate: scheduleSettings.startDate },
      commandId,
    });
    await useCase.generate(
      "tenant",
      RecurringOrderEventSchema.parse(queued(GENERATE_RECURRING_PURCHASE_ORDER)[0].payload)
    );
    expect(create).toHaveBeenCalledTimes(1);
    const record = (await useCase.list(firstActor))[0];
    expect(record).toMatchObject({
      status: "ENDED",
      nextDate: null,
      canStopReminders: true,
    });
    expect(queued(GENERATE_RECURRING_PURCHASE_ORDER)).toHaveLength(1);
    setTime("2026-02-05T19:00:00Z");
    await useCase.armReminders(firstActor.tenantId, {
      workspaceId: firstActor.workspaceId,
      orderId: record.lastOrderId!,
      deliveryId: "10000000-0000-4000-8000-000000000033",
      expiresAt: "2026-02-18T19:00:00Z",
    });
    const reminder = RecurringOrderReminderEventSchema.parse(
      queued(REMIND_RECURRING_PURCHASE_ORDER)[0].payload
    );
    expect(
      await useCase.change(firstActor, commandId, {
        action: "END",
        expectedVersion: 1,
        commandId: controlId,
      })
    ).toMatchObject({ status: "ENDED", canStopReminders: false });
    await useCase.remind(firstActor.tenantId, reminder, { sendEmail: vi.fn() });
    expect(deliverScheduledReminder).not.toHaveBeenCalled();
    expect(queued(REMIND_RECURRING_PURCHASE_ORDER)).toHaveLength(1);
  });

  it("recalculates the pending date after a cadence change and stops at the last supported year", async () => {
    const { useCase, setTime } = harness();
    setTime("2026-01-01T10:00:00Z");
    const record = await useCase.save(firstActor, null, { settings: scheduleSettings, commandId });
    const edited = await useCase.save(firstActor, record.id, {
      settings: {
        ...scheduleSettings,
        frequency: "WEEKLY",
        startDate: "2026-01-02",
        endDate: "2026-01-20",
      },
      expectedVersion: record.version,
      commandId: controlId,
    });
    expect(edited).toMatchObject({ status: "ACTIVE", nextDate: "2026-01-02" });
    const lastYear = { ...scheduleSettings, frequency: "YEARLY" as const, startDate: "9999-01-31" };
    expect(nextOrderPeriod({ ...lastYear, endDate: lastYear.startDate }, "9999-02-01")).toBeNull();
    expect(nextOrderPeriod(lastYear, "9999-02-01")).toBeNull();
  });

  it("keeps the last period whose due date fits and leaves later periods unqueued", async () => {
    const { useCase, create, queued } = harness();
    const settings = { ...scheduleSettings, frequency: "WEEKLY" as const, startDate: "9999-12-22" };
    await useCase.save(firstActor, null, { settings, commandId });
    for (let period = 0; period < 2; period++) {
      await useCase.generate(
        firstActor.tenantId,
        RecurringOrderEventSchema.parse(queued(GENERATE_RECURRING_PURCHASE_ORDER)[period].payload)
      );
    }
    expect(create.mock.calls[1][1].expectedDeliveryDate).toBe("9999-12-31");
    expect(queued(GENERATE_RECURRING_PURCHASE_ORDER)).toHaveLength(2);
    expect(nextOrderPeriod({ ...settings, dueDays: 3 }, "9999-12-23")).toBeNull();
    expect(
      nextOrderPeriod({ ...settings, startDate: "9999-12-31", dueDays: 0 }, "9999-12-31")
    ).toBe("9999-12-31");
  });

  it("exhausts an already queued or paused legacy period when its due date would overflow", async () => {
    const { useCase, create, queued, seedRecord } = harness();
    const settings = { ...scheduleSettings, startDate: "9999-12-31" };
    const record = {
      id: commandId,
      version: 1,
      reminderRevision: 1,
      authorizedBy: firstActor.userId,
      commandId,
      settings,
      status: "ACTIVE" as const,
      nextDate: settings.startDate,
      lastOrderId: "previous-order",
      issue: null,
    };
    seedRecord(firstActor, record);
    await useCase.generate(firstActor.tenantId, {
      workspaceId: firstActor.workspaceId,
      scheduleId: record.id,
      version: record.version,
      date: record.nextDate,
    });
    expect((await useCase.list(firstActor))[0]).toMatchObject({
      status: "ENDED",
      nextDate: null,
      canStopReminders: true,
    });
    seedRecord(firstActor, { ...record, status: "PAUSED" });
    await expect(
      useCase.change(firstActor, record.id, {
        action: "RESUME",
        expectedVersion: record.version,
        commandId: controlId,
      })
    ).resolves.toMatchObject({ status: "ENDED", nextDate: null, canStopReminders: true });
    expect(create).not.toHaveBeenCalled();
    expect(queued(GENERATE_RECURRING_PURCHASE_ORDER)).toHaveLength(0);
  });

  it("keeps valid reminders after a final skip and ignores delayed expired invitations", async () => {
    const { useCase, canRun, deliverScheduledReminder, queued, setTime } = harness();
    await useCase.save(firstActor, null, {
      settings: { ...scheduleSettings, frequency: "WEEKLY", endDate: "2026-02-07" },
      commandId,
    });
    await useCase.generate(
      "tenant",
      RecurringOrderEventSchema.parse(queued(GENERATE_RECURRING_PURCHASE_ORDER)[0].payload)
    );
    const record = (await useCase.list(firstActor))[0];
    const invitation = {
      workspaceId: firstActor.workspaceId,
      orderId: record.lastOrderId!,
      deliveryId: "10000000-0000-4000-8000-000000000033",
      expiresAt: "2026-02-18T19:00:00.000Z",
    };
    setTime("2026-02-05T19:00:00Z");
    await useCase.armReminders("tenant", invitation);
    await useCase.armReminders("tenant", {
      ...invitation,
      deliveryId: "10000000-0000-4000-8000-000000000034",
      expiresAt: "2026-02-05T18:00:00.000Z",
    });
    expect(queued(REMIND_RECURRING_PURCHASE_ORDER)).toHaveLength(1);
    const otherBuyer = { ...firstActor, userId: "another-buyer" };
    const stoppedGeneration = await useCase.change(otherBuyer, record.id, {
      action: "SKIP",
      expectedVersion: record.version,
      commandId: controlId,
    });
    expect(stoppedGeneration).toMatchObject({ status: "ENDED", canStopReminders: true });
    const reminder = RecurringOrderReminderEventSchema.parse(
      queued(REMIND_RECURRING_PURCHASE_ORDER)[0].payload
    );
    const sender = { sendEmail: vi.fn() };
    canRun.mockImplementation(async ({ userId }) => userId === otherBuyer.userId);
    await useCase.remind("tenant", reminder, sender);
    expect(deliverScheduledReminder).not.toHaveBeenCalled();
    canRun.mockResolvedValue(true);
    await useCase.remind("tenant", reminder, sender);
    expect(deliverScheduledReminder).toHaveBeenCalledTimes(1);
  });

  it("replays create and generation without duplicating orders and isolates configurations by workspace", async () => {
    const { useCase, create, queued } = harness();
    const input = { settings: scheduleSettings, commandId };
    const first = await useCase.save(firstActor, null, input);
    expect(await useCase.save(firstActor, null, input)).toEqual(first);
    await useCase.save(secondActor, null, {
      settings: { ...scheduleSettings, currency: "JPY", reminder: null },
      commandId,
    });
    expect((await useCase.list(secondActor))[0].settings.currency).toBe("JPY");
    const firstEvent = RecurringOrderEventSchema.parse(
      queued(GENERATE_RECURRING_PURCHASE_ORDER)[0].payload
    );
    await Promise.all([
      useCase.generate("tenant", firstEvent),
      useCase.generate("tenant", firstEvent),
    ]);
    expect(create).toHaveBeenCalledTimes(1);
    const order = create.mock.calls[0][1];
    expect(order).toMatchObject({
      workspaceId: firstActor.workspaceId,
      currency: "CAD",
      status: "DRAFT",
    });
    expect(order.lineItems.map((line) => [line.unitCostCents, line.unitPriceUnset])).toEqual([
      [0, true],
      [0, false],
    ]);
    expect((await useCase.list(firstActor))[0].nextDate).toBe("2026-02-28");
    expect((await useCase.list(secondActor))[0].nextDate).toBe("2026-01-31");
  });

  it("rejects a stale recipient and stops queued work after a pause or loss of access", async () => {
    const { useCase, canRun, create, queued } = harness();
    await expect(
      useCase.save(firstActor, null, {
        commandId,
        settings: {
          ...scheduleSettings,
          reminder: { ...scheduleSettings.reminder!, confirmedRecipient: "obsolete@example.test" },
        },
      })
    ).rejects.toThrow("supplier email changed");
    const record = await useCase.save(firstActor, null, { settings: scheduleSettings, commandId });
    const event = RecurringOrderEventSchema.parse(
      queued(GENERATE_RECURRING_PURCHASE_ORDER)[0].payload
    );
    await useCase.change(firstActor, record.id, {
      action: "PAUSE",
      expectedVersion: 1,
      commandId: controlId,
    });
    await useCase.generate("tenant", event);
    expect(create).not.toHaveBeenCalled();
    await useCase.change(firstActor, record.id, {
      action: "RESUME",
      expectedVersion: 2,
      commandId: "10000000-0000-4000-8000-000000000003",
    });
    canRun.mockResolvedValue(false);
    await useCase.generate(
      "tenant",
      RecurringOrderEventSchema.parse(queued(GENERATE_RECURRING_PURCHASE_ORDER).at(-1)?.payload)
    );
    expect((await useCase.list(firstActor))[0]).toMatchObject({
      status: "NEEDS_ATTENTION",
      issue: "ACCESS_REVOKED",
    });
  });

  it("keeps the same delivery key on failure and replay, and waits for the manual invitation", async () => {
    const { useCase, deliverScheduledReminder, queued, setTime } = harness();
    await useCase.save(firstActor, null, { settings: scheduleSettings, commandId });
    await useCase.generate(
      "tenant",
      RecurringOrderEventSchema.parse(queued(GENERATE_RECURRING_PURCHASE_ORDER)[0].payload)
    );
    expect(queued(REMIND_RECURRING_PURCHASE_ORDER)).toHaveLength(0);
    const orderId = (await useCase.list(firstActor))[0].lastOrderId!;
    const sender = { sendEmail: vi.fn() };
    setTime("2026-02-20T13:00:00Z");
    const invitation = {
      orderId,
      workspaceId: firstActor.workspaceId,
      deliveryId: "10000000-0000-4000-8000-000000000033",
      expiresAt: "2026-03-06T13:00:00.000Z",
    };
    await useCase.armReminders("tenant", invitation);
    await useCase.armReminders("tenant", invitation);
    expect(queued(REMIND_RECURRING_PURCHASE_ORDER)).toHaveLength(1);
    const retry = RecurringOrderReminderEventSchema.parse(
      queued(REMIND_RECURRING_PURCHASE_ORDER)[0].payload
    );
    expect(retry).toMatchObject({ sequence: 1, attemptDate: "2026-02-20" });
    setTime("2026-02-20T18:00:00Z");
    deliverScheduledReminder.mockRejectedValueOnce(new Error("Transport failed"));
    await expect(useCase.remind("tenant", retry, sender)).rejects.toThrow("Transport failed");
    await useCase.remind("tenant", retry, sender);
    await useCase.remind("tenant", retry, sender);
    expect(deliverScheduledReminder).toHaveBeenCalledTimes(2);
    expect(deliverScheduledReminder.mock.calls[0][3]).toBe(
      deliverScheduledReminder.mock.calls[1][3]
    );
    expect(
      RecurringOrderReminderEventSchema.parse(
        queued(REMIND_RECURRING_PURCHASE_ORDER).at(-1)?.payload
      )
    ).toMatchObject({ sequence: 2, attemptDate: "2026-02-23" });
  });

  it("flags unexpected extras and changed prices while allowing variable prices", () => {
    const baseline = [
      { description: "Monthly services", quantity: 1, unitCostCents: 0, unitPriceUnset: true },
      { description: "Included item", quantity: 1, unitCostCents: 0 },
    ];
    expect(
      compareRecurringInvoiceLines(
        baseline,
        [
          { description: "monthly SERVICES", quantity: 1, unitCostCents: 12523 },
          { description: "Included item", quantity: 1, unitCostCents: 6 },
          { description: "Extra", quantity: 1, unitCostCents: 200 },
        ],
        5
      )
    ).toEqual(["EXTRA_LINE", "PRICE_CHANGED"]);
  });
});
