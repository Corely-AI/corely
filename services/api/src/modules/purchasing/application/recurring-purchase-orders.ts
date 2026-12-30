import type { RecurringOrderInvitationSchema } from "./recurring-order-invitation.event";
import { randomUUID } from "node:crypto";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import {
  PurchaseOrderScheduleSchema,
  type ChangePurchaseOrderScheduleInput,
  type PurchaseOrderScheduleSettings,
  type SavePurchaseOrderScheduleInput,
} from "@corely/contracts";
import {
  addCivilDays,
  civilDateAt,
  parseLocalDate,
  type AuditPort,
  type ClockPort,
  type EmailSenderPort,
  type OutboxPort,
  type TransactionContext,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { z } from "zod";
import { PurchaseOrderAggregate } from "../domain/purchase-order.aggregate";
import {
  nextOrderPeriod,
  orderPeriodDueDate,
  orderScheduleRunAt,
} from "../domain/purchase-order-recurrence";
import type { PurchaseOrderRepositoryPort } from "./ports/purchase-order-repository.port";
import type { SupplierQueryPort } from "./ports/supplier-query.port";
import {
  type PurchaseScheduleActor,
  type PurchaseScheduleScope,
  type RecurringOrderRecord,
  type RecurringPurchaseOrderStore,
} from "./ports/recurring-purchase-order-store.port";
import type { SupplierInvoiceRequests } from "./supplier-invoice-requests";
import { buildLineItems } from "./use-cases/purchasing-order.helpers";

export const GENERATE_RECURRING_PURCHASE_ORDER = "purchasing.recurring-order.generate.v1";
export const REMIND_RECURRING_PURCHASE_ORDER = "purchasing.recurring-order.remind.v1";
export const RecurringOrderEventSchema = z.object({
  workspaceId: z.string().min(1),
  scheduleId: z.string().uuid(),
  version: z.number().int().positive(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
export const RecurringOrderReminderEventSchema = RecurringOrderEventSchema.extend({
  expiresAt: z.string().datetime(),
  deliveryId: z.string().uuid(),
  attemptDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sequence: z.number().int().positive(),
});
const PROVIDER_RETRY_WINDOW_MS = 23 * 60 * 60 * 1_000;

const generationExhausted = (record: RecurringOrderRecord) =>
  record.generationExhausted ?? record.finalPeriodGenerated ?? false;

const canStopReminders = (record: RecurringOrderRecord) =>
  record.status === "ENDED" &&
  generationExhausted(record) &&
  Boolean(record.settings.reminder && record.lastOrderId);

const publicSchedule = (record: RecurringOrderRecord) =>
  PurchaseOrderScheduleSchema.parse({ ...record, canStopReminders: canStopReminders(record) });

type Dependencies = {
  store: RecurringPurchaseOrderStore;
  orders: Pick<PurchaseOrderRepositoryPort, "create">;
  suppliers: SupplierQueryPort;
  requests: Pick<SupplierInvoiceRequests, "scheduleRecipient" | "deliverScheduledReminder">;
  canRun: (actor: PurchaseScheduleActor, tx: TransactionContext) => Promise<boolean>;
  clock: ClockPort;
  unitOfWork: UnitOfWorkPort;
  outbox: OutboxPort;
  audit: AuditPort;
};

export class RecurringPurchaseOrders {
  constructor(private readonly deps: Dependencies) {}

  async list(scope: PurchaseScheduleScope) {
    return (await this.deps.store.list(scope)).map(publicSchedule);
  }

  async preview(scope: PurchaseScheduleScope, supplierId: string) {
    return { recipient: await this.deps.requests.scheduleRecipient(scope.tenantId, supplierId) };
  }

  save(actor: PurchaseScheduleActor, id: string | null, input: SavePurchaseOrderScheduleInput) {
    const scheduleId = id ?? input.commandId;
    return this.deps.unitOfWork.withinTransaction(async (tx) => {
      await this.deps.store.lock(actor, scheduleId, tx);
      const old = await this.deps.store.get(actor, scheduleId, tx);
      if (old?.commandId === input.commandId) {
        return publicSchedule(old);
      }
      if (id && !old) {
        throw new NotFoundException("Purchase order schedule not found.");
      }
      if (old?.status === "ENDED" || old?.version !== input.expectedVersion) {
        throw new ConflictException("The schedule changed. Reload it before saving.");
      }
      await this.validateSettings(actor, input.settings, tx);
      const today = civilDateAt(this.deps.clock.now(), input.settings.timeZone);
      const timingChanged =
        old &&
        (old.settings.frequency !== input.settings.frequency ||
          old.settings.startDate !== input.settings.startDate ||
          old.settings.endDate !== input.settings.endDate ||
          old.settings.timeZone !== input.settings.timeZone);
      const latestOrder =
        timingChanged && old.lastOrderId
          ? await this.deps.store.getOrigin(actor, old.lastOrderId, tx)
          : null;
      const pendingFrom = timingChanged
        ? latestOrder && addCivilDays(latestOrder.date, 1)
        : old?.nextDate;
      const earliest = pendingFrom && pendingFrom > today ? pendingFrom : today;
      const nextDate = nextOrderPeriod(input.settings, earliest);
      const record: RecurringOrderRecord = {
        id: scheduleId,
        version: (old?.version ?? 0) + 1,
        reminderRevision: (old?.reminderRevision ?? 0) + 1,
        settings: input.settings,
        status: old?.status === "PAUSED" ? "PAUSED" : nextDate ? "ACTIVE" : "ENDED",
        nextDate,
        lastOrderId: old?.lastOrderId ?? null,
        issue: null,
        authorizedBy: actor.userId,
        commandId: input.commandId,
      };
      return this.commit(actor, record, old ? "edited" : "created", tx);
    });
  }

  change(actor: PurchaseScheduleActor, id: string, input: ChangePurchaseOrderScheduleInput) {
    return this.deps.unitOfWork.withinTransaction(async (tx) => {
      await this.deps.store.lock(actor, id, tx);
      const current = await this.deps.store.get(actor, id, tx);
      if (!current) {
        throw new NotFoundException("Purchase order schedule not found.");
      }
      if (current.commandId === input.commandId) {
        return publicSchedule(current);
      }
      const stoppingRemainingReminders = input.action === "END" && canStopReminders(current);
      if (
        current.version !== input.expectedVersion ||
        (current.status === "ENDED" && !stoppingRemainingReminders)
      ) {
        throw new ConflictException("The schedule changed. Reload it before taking action.");
      }
      const record = {
        ...current,
        version: current.version + 1,
        reminderRevision: current.reminderRevision + (input.action === "SKIP" ? 0 : 1),
        // Skipping a period does not grant authority for reminders already queued.
        authorizedBy: input.action === "SKIP" ? current.authorizedBy : actor.userId,
        commandId: input.commandId,
      };
      switch (input.action) {
        case "PAUSE":
          record.status = "PAUSED";
          break;
        case "END":
          record.status = "ENDED";
          record.nextDate = null;
          record.generationExhausted = false;
          break;
        case "RESUME":
          await this.validateSettings(actor, record.settings, tx);
          if (record.nextDate && !orderPeriodDueDate(record.nextDate, record.settings.dueDays)) {
            record.nextDate = null;
            record.generationExhausted = true;
          }
          record.status = record.nextDate ? "ACTIVE" : "ENDED";
          record.issue = null;
          break;
        case "SKIP":
          record.nextDate = record.nextDate
            ? nextOrderPeriod(record.settings, addCivilDays(record.nextDate, 1))
            : null;
          if (!record.nextDate) {
            record.status = "ENDED";
            record.generationExhausted = true;
          }
          break;
      }
      return this.commit(actor, record, input.action.toLowerCase(), tx);
    });
  }

  async generate(tenantId: string, event: z.infer<typeof RecurringOrderEventSchema>) {
    const scope = { tenantId, workspaceId: event.workspaceId };
    await this.deps.unitOfWork.withinTransaction(async (tx) => {
      await this.deps.store.lock(scope, event.scheduleId, tx);
      const record = await this.deps.store.get(scope, event.scheduleId, tx);
      if (
        !record ||
        record.status !== "ACTIVE" ||
        record.version !== event.version ||
        record.nextDate !== event.date
      ) {
        return;
      }
      const actor = { ...scope, userId: record.authorizedBy };
      if (!(await this.deps.canRun(actor, tx))) {
        await this.commit(
          actor,
          { ...record, status: "NEEDS_ATTENTION", issue: "ACCESS_REVOKED" },
          "blocked",
          tx
        );
        return;
      }
      const dueDate = orderPeriodDueDate(event.date, record.settings.dueDays);
      if (!dueDate) {
        // A job enqueued before due-date bounds were enforced may still reach the worker.
        await this.commit(
          actor,
          { ...record, status: "ENDED", nextDate: null, generationExhausted: true },
          "exhausted",
          tx
        );
        return;
      }
      const supplier = await this.deps.suppliers.getSupplierById(
        tenantId,
        record.settings.supplierPartyId,
        tx
      );
      if (!supplier || supplier.archivedAt) {
        await this.commit(
          actor,
          { ...record, status: "NEEDS_ATTENTION", issue: "SUPPLIER_UNAVAILABLE" },
          "blocked",
          tx
        );
        return;
      }
      const period = await this.deps.store.getPeriod(scope, record.id, event.date, tx);
      const orderId = period?.orderId ?? randomUUID();
      if (!period) {
        const order = PurchaseOrderAggregate.createDraft({
          id: orderId,
          tenantId,
          workspaceId: scope.workspaceId,
          schedulePriceToleranceMinor: record.settings.priceToleranceMinor,
          supplierPartyId: supplier.id,
          supplierContactPartyId: null,
          orderDate: parseLocalDate(event.date),
          expectedDeliveryDate: dueDate,
          currency: record.settings.currency,
          lineItems: buildLineItems({
            idGenerator: { newId: randomUUID },
            lineItems: record.settings.lines.map(
              ({ description, quantity, expectedUnitPriceMinor }) => ({
                description,
                quantity,
                unitCostCents: expectedUnitPriceMinor ?? 0,
                unitPriceUnset: expectedUnitPriceMinor === null,
              })
            ),
          }),
          now: this.deps.clock.now(),
        });
        await this.deps.orders.create(tenantId, order, tx);
        await this.deps.store.savePeriod(
          scope,
          record.id,
          event.date,
          { orderId, remindersSent: 0 },
          tx
        );
        await this.deps.store.setOrigin(
          scope,
          orderId,
          {
            scheduleId: record.id,
            date: event.date,
            version: record.reminderRevision,
            dueDate,
          },
          tx
        );
      }
      const nextDate = nextOrderPeriod(record.settings, addCivilDays(event.date, 1));
      await this.commit(
        actor,
        {
          ...record,
          status: nextDate ? "ACTIVE" : "ENDED",
          nextDate,
          lastOrderId: orderId,
          generationExhausted: !nextDate,
        },
        "generated",
        tx
      );
    });
  }

  async armReminders(tenantId: string, event: z.infer<typeof RecurringOrderInvitationSchema>) {
    const scope = { tenantId, workspaceId: event.workspaceId };
    await this.deps.unitOfWork.withinTransaction(async (tx) => {
      const origin = await this.deps.store.getOrigin(scope, event.orderId, tx);
      if (!origin) {
        return;
      }
      await this.deps.store.lock(scope, origin.scheduleId, tx);
      const record = await this.deps.store.get(scope, origin.scheduleId, tx);
      const policy = record?.settings.reminder;
      if (
        !record ||
        !policy ||
        (record.status !== "ACTIVE" && !canStopReminders(record)) ||
        record.reminderRevision !== origin.version
      ) {
        return;
      }
      const period = await this.deps.store.getPeriod(scope, record.id, origin.date, tx);
      if (
        !period ||
        period.reminderDeliveryId === event.deliveryId ||
        period.remindersSent >= policy.limit
      ) {
        return;
      }
      const now = this.deps.clock.now();
      const expiresAt = new Date(event.expiresAt);
      const today = civilDateAt(now, record.settings.timeZone);
      const attemptDate = origin.dueDate > today ? origin.dueDate : today;
      if (
        now >= expiresAt ||
        orderScheduleRunAt(attemptDate, record.settings.timeZone) >= expiresAt
      ) {
        return;
      }
      await this.deps.store.savePeriod(
        scope,
        record.id,
        origin.date,
        {
          ...period,
          reminderDeliveryId: event.deliveryId,
          reminderAttempt: undefined,
        },
        tx
      );
      await this.enqueueReminder(
        scope,
        record,
        {
          workspaceId: event.workspaceId,
          scheduleId: record.id,
          version: record.reminderRevision,
          date: origin.date,
          deliveryId: event.deliveryId,
          expiresAt: event.expiresAt,
          attemptDate,
          sequence: period.remindersSent + 1,
        },
        tx
      );
    });
  }

  async remind(
    tenantId: string,
    event: z.infer<typeof RecurringOrderReminderEventSchema>,
    sender: EmailSenderPort
  ) {
    const scope = { tenantId, workspaceId: event.workspaceId };
    const accepted = await this.deps.unitOfWork.withinTransaction(async (tx) => {
      const current = await this.openReminder(scope, event, tx);
      if (!current) {
        return false;
      }
      const { record, period } = current;
      if (period.reminderAttempt?.sequence === event.sequence) {
        return true;
      }
      // Persist the start of the provider's idempotency window before attempting delivery.
      await this.deps.store.savePeriod(
        scope,
        record.id,
        event.date,
        {
          ...period,
          reminderAttempt: {
            sequence: event.sequence,
            startedAt: this.deps.clock.now().toISOString(),
          },
        },
        tx
      );
      return true;
    });
    if (!accepted) {
      return;
    }
    await this.deps.unitOfWork.withinTransaction(async (tx) => {
      const current = await this.openReminder(scope, event, tx);
      if (!current) {
        return;
      }
      const { record, policy, period } = current;
      if (
        !period.reminderAttempt ||
        this.deps.clock.now().getTime() - Date.parse(period.reminderAttempt.startedAt) >=
          PROVIDER_RETRY_WINDOW_MS
      ) {
        throw Object.assign(new Error("Supplier reminder retry window expired"), {
          retryable: false,
        });
      }
      const result = await this.deps.requests.deliverScheduledReminder(
        scope,
        period.orderId,
        policy.confirmedRecipient,
        `purchase-order-reminder/${record.id}/${event.date}/${event.deliveryId}/${event.sequence}`,
        sender,
        tx,
        event.deliveryId
      );
      if (result !== "SENT") {
        return;
      }
      await this.deps.store.savePeriod(
        scope,
        record.id,
        event.date,
        {
          ...period,
          remindersSent: event.sequence,
          reminderAttempt: undefined,
        },
        tx
      );
      await this.deps.audit.log(
        {
          tenantId: scope.tenantId,
          userId: record.authorizedBy,
          entityId: period.orderId,
          entityType: "PurchaseOrder",
          action: "purchasing.recurring-order.reminder-sent",
          metadata: {
            workspaceId: scope.workspaceId,
            scheduleId: record.id,
            periodDate: event.date,
          },
        },
        tx
      );
      const today = civilDateAt(this.deps.clock.now(), record.settings.timeZone);
      const nextAttempt = addCivilDays(today, policy.intervalDays);
      const nextSequence = event.sequence + 1;
      if (
        orderScheduleRunAt(nextAttempt, record.settings.timeZone) < new Date(event.expiresAt) &&
        nextSequence <= policy.limit
      ) {
        await this.enqueueReminder(
          scope,
          record,
          { ...event, attemptDate: nextAttempt, sequence: nextSequence },
          tx
        );
      }
    });
  }

  private async openReminder(
    scope: PurchaseScheduleScope,
    event: z.infer<typeof RecurringOrderReminderEventSchema>,
    tx: TransactionContext
  ) {
    await this.deps.store.lock(scope, event.scheduleId, tx);
    const record = await this.deps.store.get(scope, event.scheduleId, tx);
    const policy = record?.settings.reminder;
    if (
      !record ||
      !policy ||
      (record.status !== "ACTIVE" && !canStopReminders(record)) ||
      record.reminderRevision !== event.version ||
      event.sequence > policy.limit ||
      this.deps.clock.now() >= new Date(event.expiresAt) ||
      !(await this.deps.canRun({ ...scope, userId: record.authorizedBy }, tx))
    ) {
      return null;
    }
    const period = await this.deps.store.getPeriod(scope, record.id, event.date, tx);
    return period?.reminderDeliveryId === event.deliveryId &&
      period.remindersSent + 1 === event.sequence
      ? { record, period, policy }
      : null;
  }

  private async validateSettings(
    actor: PurchaseScheduleActor,
    settings: PurchaseOrderScheduleSettings,
    tx: TransactionContext
  ) {
    const supplier = await this.deps.suppliers.getSupplierById(
      actor.tenantId,
      settings.supplierPartyId,
      tx
    );
    if (!supplier || supplier.archivedAt) {
      throw new BadRequestException("Choose an available supplier.");
    }
    if (
      settings.reminder &&
      settings.reminder.confirmedRecipient !==
        (await this.deps.requests.scheduleRecipient(actor.tenantId, settings.supplierPartyId, tx))
    ) {
      throw new ConflictException("The supplier email changed. Preview the recipient again.");
    }
  }

  private async commit(
    actor: PurchaseScheduleActor,
    record: RecurringOrderRecord,
    action: string,
    tx: TransactionContext
  ) {
    await this.deps.store.save(actor, record, tx);
    if (record.status === "ACTIVE" && record.nextDate) {
      await this.deps.outbox.enqueue(
        {
          tenantId: actor.tenantId,
          eventType: GENERATE_RECURRING_PURCHASE_ORDER,
          payload: {
            workspaceId: actor.workspaceId,
            scheduleId: record.id,
            version: record.version,
            date: record.nextDate,
          },
          availableAt: orderScheduleRunAt(record.nextDate, record.settings.timeZone),
          dispatch: "outbox-only",
        },
        tx
      );
    }
    await this.deps.audit.log(
      {
        tenantId: actor.tenantId,
        userId: actor.userId,
        entityType: "PurchaseOrderSchedule",
        entityId: record.id,
        action: `purchasing.recurring-order.${action}`,
        metadata: {
          workspaceId: actor.workspaceId,
          version: record.version,
          nextDate: record.nextDate,
        },
      },
      tx
    );
    return publicSchedule(record);
  }

  private enqueueReminder(
    scope: PurchaseScheduleScope,
    record: RecurringOrderRecord,
    event: z.infer<typeof RecurringOrderReminderEventSchema>,
    tx: TransactionContext
  ) {
    return this.deps.outbox.enqueue(
      {
        tenantId: scope.tenantId,
        eventType: REMIND_RECURRING_PURCHASE_ORDER,
        payload: event,
        availableAt: orderScheduleRunAt(event.attemptDate, record.settings.timeZone),
        dispatch: "outbox-only",
      },
      tx
    );
  }
}
