import {
  type CancelPaymentBatch,
  type PaymentBatchDetail,
  type PaymentBatchLine,
  type PaymentBatchManifest,
  type PaymentBatchSelection,
  type PaymentBatchSource,
  type PaymentBatchSourceKind,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  type AuditPort,
  type ClockPort,
  type OutboxPort,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { CLOCK_PORT_TOKEN } from "../../../shared/ports/clock.port";
import {
  IDEMPOTENCY_STORAGE_PORT_TOKEN,
  type IdempotencyStoragePort,
} from "../../../shared/ports/idempotency-storage.port";
import {
  paymentSourceRevision,
  type PaymentBatchActor,
  type PaymentSourceReader,
  type PaymentSourceLine,
} from "../../../shared/payment-batches/payment-source";
import { SpendSafetyService } from "../../spend-safety/public";
import {
  PaymentBatchChangedError,
  paymentBatchSubtotals,
  paymentSourceKey,
  sourceKinds,
} from "../domain/payment-batch";
import { PaymentBatchStore } from "./payment-batch-store";

export const PAYMENT_SOURCE_READERS = Symbol("PAYMENT_SOURCE_READERS");

const orderedKinds = ["CLAIM", "BILL"] as const;
const replaySchema = z.object({ fingerprint: z.string(), id: z.string().uuid() });
type BatchCommand =
  | { action: "CREATED"; lines: PaymentBatchSelection[] }
  | { action: "UPDATED"; id: string; version: number; lines: PaymentBatchSelection[] }
  | { action: "REOPENED"; id: string; version: number }
  | ({ action: "CANCELLED"; id: string } & CancelPaymentBatch);

@Injectable()
export class PaymentBatchService {
  private readonly logger = new Logger(PaymentBatchService.name);

  constructor(
    private readonly store: PaymentBatchStore,
    @Inject(SpendSafetyService)
    private readonly safety: Pick<SpendSafetyService, "inspect" | "inspectLocked">,
    @Inject(PAYMENT_SOURCE_READERS)
    private readonly sources: Record<PaymentBatchSourceKind, PaymentSourceReader>,
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: UnitOfWorkPort,
    @Inject(IDEMPOTENCY_STORAGE_PORT_TOKEN) private readonly idempotency: IdempotencyStoragePort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort
  ) {}

  async candidates(kind: PaymentBatchSourceKind, cursor: string | undefined, ctx: UseCaseContext) {
    const actor = this.actor(ctx);
    const available = await this.availableSources(actor);
    this.requireKinds([kind], available);
    const { lines, nextCursor } = await this.sources[kind].list(actor, cursor);
    return {
      items: await Promise.all(
        lines.map((line) => this.evaluate(line.source, actor, undefined, undefined, false, line))
      ),
      nextCursor,
    };
  }

  async history(cursor: string | undefined, ctx: UseCaseContext) {
    const actor = this.actor(ctx);
    const availableSources = await this.availableSources(actor);
    const { items, nextCursor } = await this.store.list(actor, availableSources, cursor);
    return {
      items: items.map(({ lines, ...manifest }) => ({ ...manifest, lineCount: lines.length })),
      nextCursor,
      availableSources,
    };
  }

  async preview(sources: PaymentBatchSource[], batchId: string | undefined, ctx: UseCaseContext) {
    const actor = this.actor(ctx);
    const available = await this.availableSources(actor);
    this.requireKinds(sourceKinds(sources), available);
    const batch = batchId ? await this.manifest(actor, batchId, available) : null;
    if (batch?.status === "CANCELLED") {
      throw new ConflictError("A cancelled payment batch cannot be edited.");
    }
    const lines = await Promise.all(
      sources.map((source) => this.evaluate(source, actor, batch?.id))
    );
    return { lines, subtotals: paymentBatchSubtotals(lines) };
  }

  async get(id: string, ctx: UseCaseContext, tx?: TransactionContext) {
    const actor = this.actor(ctx);
    const available = await this.availableSources(actor, tx);
    const batch = await this.manifest(actor, id, available, tx);
    return this.present(batch, actor, available, tx);
  }

  async reconciliationManifest(id: string, ctx: UseCaseContext, tx?: TransactionContext) {
    const actor = this.actor(ctx);
    return this.manifest(actor, id, await this.availableSources(actor, tx), tx);
  }

  async lockReconciliationLine(
    id: string,
    version: number,
    source: PaymentBatchSource,
    ctx: UseCaseContext,
    tx: TransactionContext
  ) {
    const actor = this.actor(ctx);
    const observed = await this.reconciliationManifest(id, ctx, tx);
    if (observed.version !== version) {
      throw new PaymentBatchChangedError(
        "The payment batch changed. Refresh the reconciliation view."
      );
    }
    if (
      !observed.lines.some((line) => paymentSourceKey(line.source) === paymentSourceKey(source))
    ) {
      throw new NotFoundError("Payment batch item not found.");
    }
    await this.sources[source.kind].lock(actor, [source.id], tx);
    await this.store.lock(actor, tx);
    const current = await this.reconciliationManifest(id, ctx, tx);
    if (
      current.version !== version ||
      current.status !== "DRAFT" ||
      (await this.store.reservation(actor, source, tx)) !== id
    ) {
      throw new PaymentBatchChangedError(
        "The payment batch item changed. Refresh the reconciliation view."
      );
    }
    return actor;
  }

  create(lines: PaymentBatchSelection[], key: string, ctx: UseCaseContext) {
    return this.command({ action: "CREATED", lines }, key, ctx);
  }

  /** Check a policy-selected source in the caller's transaction before exposing or reserving it. */
  async requireRuleSelection(
    source: PaymentBatchSource,
    ctx: UseCaseContext,
    tx: TransactionContext
  ) {
    const actor = this.actor(ctx);
    this.requireKinds([source.kind], await this.availableSources(actor, tx));
    await this.sources[source.kind].lock(actor, [source.id], tx);
    await this.store.lock(actor, tx);
    return this.evaluate(source, actor, undefined, tx, true);
  }

  update(
    id: string,
    version: number,
    lines: PaymentBatchSelection[],
    key: string,
    ctx: UseCaseContext
  ) {
    return this.command({ action: "UPDATED", id, version, lines }, key, ctx);
  }

  reopen(id: string, version: number, key: string, ctx: UseCaseContext) {
    return this.command({ action: "REOPENED", id, version }, key, ctx);
  }

  cancel(id: string, input: CancelPaymentBatch, key: string, ctx: UseCaseContext) {
    return this.command({ action: "CANCELLED", id, ...input }, key, ctx);
  }

  /** Revalidate a draft and keep owner/reservation locks until its consumer commits. */
  async requireCurrent(
    id: string,
    version: number,
    ctx: UseCaseContext,
    tx: TransactionContext
  ): Promise<PaymentBatchDetail> {
    const actor = this.actor(ctx);
    const available = await this.availableSources(actor, tx);
    const observed = await this.manifest(actor, id, available, tx);
    this.assertEditable(observed, version);
    await this.lockSources(actor, observed.lines, tx);
    await this.store.lock(actor, tx);
    const batch = await this.manifest(actor, id, available, tx);
    this.assertEditable(batch, version);
    if (!batch.lines.length) {
      throw new ConflictError("Choose at least one outstanding item.");
    }
    const detail = await this.present(batch, actor, available, tx, true);
    for (const line of detail.lines) {
      if (line.state !== "READY" || (await this.store.reservation(actor, line.source, tx)) !== id) {
        throw new ConflictError("A payment batch item changed. Review the saved draft first.");
      }
    }
    return detail;
  }

  private command(input: BatchCommand, key: string, ctx: UseCaseContext) {
    const actor = this.actor(ctx);
    const fingerprint = paymentSourceRevision(input);
    const actionKey = JSON.stringify(["finance.payment-batch", actor.workspaceId, actor.userId]);
    const requested = "lines" in input ? input.lines : [];

    const execute = async (tx: TransactionContext) => {
      const available = await this.availableSources(actor, tx);
      this.requireKinds(sourceKinds(requested.map(({ source }) => source)), available);
      const observed = "id" in input ? await this.manifest(actor, input.id, available, tx) : null;
      await this.lockSources(actor, [...(observed?.lines ?? []), ...requested], tx);
      await this.store.lock(actor, tx);
      const stored = await this.idempotency.get(actionKey, actor.tenantId, key, tx);
      if (stored) {
        const replay = replaySchema.parse(stored.body);
        if (replay.fingerprint !== fingerprint) {
          throw new ConflictError(
            "The idempotency key is already used for a different payment batch command."
          );
        }
        // A retry preserves the write, then reads the current owner data with the actor's current access.
        return this.present(
          await this.manifest(actor, replay.id, available, tx),
          actor,
          available,
          tx
        );
      }

      const current = "id" in input ? await this.manifest(actor, input.id, available, tx) : null;
      if ("version" in input && current) {
        if (observed?.version !== current.version) {
          throw new ConflictError("The payment batch changed. Reopen the current draft.");
        }
        this.assertEditable(current, input.version);
      }
      const batch = await this.apply(input, current, actor, tx);
      // Calculate totals before commit so invalid amounts cannot leave a partial reservation.
      const detail = await this.present(batch, actor, available, tx);
      await this.store.save(actor, batch, tx);
      const metadata = {
        workspaceId: actor.workspaceId,
        version: batch.version,
        sourceCount: batch.lines.length,
      };
      const action = `finance.payment-batch.${input.action.toLowerCase()}`;
      const previousSources = new Set(
        (current?.lines ?? []).map(({ source }) => paymentSourceKey(source))
      );
      const currentSources = new Set(batch.lines.map(({ source }) => paymentSourceKey(source)));
      const addedSources = [...currentSources].filter((source) => !previousSources.has(source));
      const removedSources = [...previousSources].filter((source) => !currentSources.has(source));
      await this.audit.log(
        {
          tenantId: actor.tenantId,
          userId: actor.userId,
          action,
          entityType: "PaymentBatch",
          entityId: batch.id,
          metadata: {
            ...metadata,
            addedSources,
            removedSources,
            ...(input.action === "CANCELLED" ? { reason: input.reason } : {}),
          },
        },
        tx
      );
      await this.outbox.enqueue(
        {
          tenantId: actor.tenantId,
          eventType: action,
          payload: { batchId: batch.id, ...metadata },
          correlationId: ctx.correlationId,
          dispatch: "outbox-only",
        },
        tx
      );
      await this.idempotency.store(
        actionKey,
        actor.tenantId,
        key,
        { body: { fingerprint, id: batch.id } },
        tx
      );
      return detail;
    };
    return ctx.transaction ? execute(ctx.transaction) : this.unitOfWork.withinTransaction(execute);
  }

  private async apply(
    input: BatchCommand,
    current: PaymentBatchManifest | null,
    actor: PaymentBatchActor,
    tx: TransactionContext
  ): Promise<PaymentBatchManifest> {
    const now = this.clock.now().toISOString();
    if (input.action === "CREATED") {
      const id = randomUUID();
      await this.reserveAdded(actor, id, input.lines, [], tx);
      return {
        id,
        createdBy: actor.userId,
        createdAt: now,
        updatedAt: now,
        version: 1,
        status: "DRAFT",
        cancellation: null,
        sourceKinds: sourceKinds(input.lines.map(({ source }) => source)),
        lines: input.lines,
      };
    }
    if (!current) {
      throw new NotFoundError("Payment batch not found");
    }
    const versioned = { ...current, updatedAt: now, version: current.version + 1 };
    if (input.action === "CANCELLED") {
      await this.release(actor, current.id, current.lines, tx);
      return {
        ...versioned,
        status: "CANCELLED",
        cancellation: { at: now, actorId: actor.userId, reason: input.reason },
      };
    }
    if (input.action === "REOPENED") {
      return versioned;
    }
    await this.reserveAdded(actor, current.id, input.lines, current.lines, tx);
    const retained = new Set(input.lines.map(({ source }) => paymentSourceKey(source)));
    await this.release(
      actor,
      current.id,
      current.lines.filter(({ source }) => !retained.has(paymentSourceKey(source))),
      tx
    );
    const kinds = sourceKinds(input.lines.map(({ source }) => source));
    return {
      ...versioned,
      lines: input.lines,
      // Empty drafts retain their prior access scope while the operator corrects a selection.
      sourceKinds: kinds.length ? kinds : current.sourceKinds,
    };
  }

  private async reserveAdded(
    actor: PaymentBatchActor,
    batchId: string,
    lines: PaymentBatchSelection[],
    previous: PaymentBatchSelection[],
    tx: TransactionContext
  ) {
    const priorRevisions = new Map(
      previous.map(({ source, revision }) => [paymentSourceKey(source), revision])
    );
    for (const { source, revision } of lines) {
      const before = priorRevisions.get(paymentSourceKey(source));
      if (before) {
        if (before !== revision) {
          throw new ConflictError(
            "Remove the old line before selecting a corrected source revision."
          );
        }
        // Keep the original reservation while reporting any changes in the returned draft.
        await this.evaluate(source, actor, batchId, tx, true);
        continue;
      }
      const line = await this.evaluate(source, actor, batchId, tx, true);
      if (line.state !== "READY" || line.revision !== revision) {
        throw new ConflictError(
          "A selected payment item changed. Refresh the preview and select eligible items."
        );
      }
      await this.store.reserve(actor, source, batchId, tx);
    }
  }

  private async release(
    actor: PaymentBatchActor,
    batchId: string,
    selections: PaymentBatchSelection[],
    tx: TransactionContext
  ) {
    for (const { source } of selections) {
      if ((await this.store.reservation(actor, source, tx)) === batchId) {
        await this.store.reserve(actor, source, null, tx);
      }
    }
  }

  private async present(
    manifest: PaymentBatchManifest,
    actor: PaymentBatchActor,
    availableSources: PaymentBatchSourceKind[],
    tx?: TransactionContext,
    lockSafety = false
  ): Promise<PaymentBatchDetail> {
    const lines = await Promise.all(
      manifest.lines.map(async ({ source, revision }) => {
        const line = await this.evaluate(source, actor, manifest.id, tx, lockSafety);
        return line.revision !== revision && line.state === "READY"
          ? { ...line, state: "STALE" as const, holdReason: "STALE" as const }
          : line;
      })
    );
    return {
      manifest,
      availableSources,
      lines,
      subtotals: manifest.status === "DRAFT" ? paymentBatchSubtotals(lines) : [],
    };
  }

  private async evaluate(
    source: PaymentBatchSource,
    actor: PaymentBatchActor,
    batchId?: string,
    tx?: TransactionContext,
    lockSafety = false,
    listed?: PaymentSourceLine
  ): Promise<PaymentBatchLine> {
    const record = listed ?? (await this.sources[source.kind].find(actor, source.id, tx));
    if (!record) {
      return {
        source,
        revision: null,
        payee: null,
        documentRef: null,
        amountMinor: null,
        currency: null,
        scale: null,
        dueDate: null,
        state: "INELIGIBLE",
        holdReason: "SOURCE_UNAVAILABLE",
        spendReasons: [],
      };
    }
    const { ownerRevision, issue, ...facts } = record;
    if (issue) {
      return { ...facts, revision: null, state: "INELIGIBLE", holdReason: issue, spendReasons: [] };
    }
    const reservedBy = await this.store.reservation(actor, source, tx);
    if (reservedBy && reservedBy !== batchId) {
      return {
        ...facts,
        revision: null,
        state: "RESERVED",
        holdReason: "RESERVED",
        spendReasons: [],
      };
    }
    try {
      const spendSource = { kind: source.kind, id: source.id };
      const safety =
        lockSafety && tx
          ? await this.safety.inspectLocked(spendSource, actor, tx)
          : await this.safety.inspect(spendSource, actor, tx);
      const revision = paymentSourceRevision([
        ownerRevision,
        safety.revision,
        safety.clearance?.at,
      ]);
      return safety.status === "HELD"
        ? {
            ...facts,
            revision,
            state: "HELD",
            holdReason: "SPEND_HOLD",
            spendReasons: safety.reasons,
          }
        : { ...facts, revision, state: "READY", holdReason: null, spendReasons: [] };
    } catch (error) {
      this.logger.warn(
        `Payment source spend check unavailable (${error instanceof Error ? error.name : "unknown"})`
      );
      return {
        ...facts,
        revision: null,
        state: "HELD",
        holdReason: "CHECK_UNAVAILABLE",
        spendReasons: [],
      };
    }
  }

  private async lockSources(
    actor: PaymentBatchActor,
    selections: PaymentBatchSelection[],
    tx: TransactionContext
  ) {
    for (const kind of orderedKinds) {
      const ids = [
        ...new Set(
          selections.filter(({ source }) => source.kind === kind).map(({ source }) => source.id)
        ),
      ];
      if (ids.length) {
        await this.sources[kind].lock(actor, ids, tx);
      }
    }
  }

  private actor(ctx: UseCaseContext): PaymentBatchActor {
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenError("Workspace access is required.");
    }
    return { ...ctx, tenantId, workspaceId, userId };
  }

  private async availableSources(actor: PaymentBatchActor, tx?: TransactionContext) {
    const authorized = await Promise.all(
      orderedKinds.map((kind) => this.sources[kind].canAccess(actor, tx))
    );
    const available = orderedKinds.filter((_, index) => authorized[index]);
    if (!available.length) {
      throw new ForbiddenError("Payment batch preparation is unavailable for this workspace role.");
    }
    return available;
  }

  private requireKinds(kinds: PaymentBatchSourceKind[], available: PaymentBatchSourceKind[]) {
    if (kinds.some((kind) => !available.includes(kind))) {
      throw new ForbiddenError("Permission is required for every selected source.");
    }
  }

  private async manifest(
    actor: PaymentBatchActor,
    id: string,
    available: PaymentBatchSourceKind[],
    tx?: TransactionContext
  ) {
    const batch = await this.store.find(actor, id, tx);
    if (!batch || batch.sourceKinds.some((kind) => !available.includes(kind))) {
      throw new NotFoundError("Payment batch not found.");
    }
    return batch;
  }

  private assertEditable(batch: PaymentBatchManifest, expectedVersion: number) {
    if (batch.status !== "DRAFT" || batch.version !== expectedVersion) {
      throw new ConflictError("The payment batch changed. Reopen the current draft.");
    }
  }
}
