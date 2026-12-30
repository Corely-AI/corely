import { createHash } from "node:crypto";
import { zipSync } from "fflate";
import {
  VendorBillExportBatchSchema,
  VendorBillExportIdSchema,
  type VendorBillExportBatch,
  type VendorBillExportRow,
} from "@corely/contracts";
import {
  ConflictError,
  NotFoundError,
  RateLimitError,
  ValidationError,
  type AuditPort,
  type ClockPort,
  type OutboxPort,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { z } from "zod";
import { MAX_INBOUND_ATTACHMENT_BYTES } from "../../../shared/inbound-email/receipt-attachment";
import type { IdempotencyStoragePort } from "../../../shared/ports/idempotency-storage.port";
import { safeCsvCell } from "../../../shared/utils/safe-csv";
import type { VendorBillDocumentsPort } from "../../documents/public";
import type { VendorBillAggregate } from "../domain/vendor-bill.aggregate";
import type { WorkspaceScope } from "./invoice-email-intake";
import type { VendorBillRepositoryPort } from "./ports/vendor-bill-repository.port";
import type { VendorBillExportStore } from "./ports/vendor-bill-export-store.port";

const replaySchema = z.object({
  selection: VendorBillExportIdSchema,
  batchId: VendorBillExportIdSchema,
});
const fileExtensions: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "application/xml": "xml",
};
type Actor = WorkspaceScope & { userId: string };
const exportAction = (scope: WorkspaceScope) => `purchasing.bill-export:${scope.workspaceId}`;

export class VendorBillExportService {
  private activeArchives = 0;

  constructor(
    private readonly deps: {
      bills: Pick<VendorBillRepositoryPort, "findByIdForUpdate">;
      documents: Pick<VendorBillDocumentsPort, "read">;
      store: VendorBillExportStore;
      idempotency: IdempotencyStoragePort;
      unitOfWork: UnitOfWorkPort;
      audit: AuditPort;
      outbox: OutboxPort;
      clock: ClockPort;
    }
  ) {}

  async recent(scope: WorkspaceScope) {
    return { items: await this.deps.store.recent(scope) };
  }

  async filingState(scope: WorkspaceScope, billId: string, revision: string) {
    const last = await this.deps.store.recentRow(scope, billId);
    if (!last) {
      return "NOT_EXPORTED" as const;
    }
    return last.row.revision === revision ? ("EXPORTED" as const) : ("CHANGED" as const);
  }

  prepare(scope: Actor, ids: string[], key: string) {
    const billIds = [...new Set(ids)].sort();
    const selection = digest(billIds);
    const action = exportAction(scope);
    const actionForActor = `${action}:${scope.userId}`;
    return this.deps.unitOfWork.withinTransaction(async (tx) => {
      // The workspace lock protects the recent-batch index. Consistent bill lock order
      // lets payment, review and correction commands continue to lock their own bill only.
      await this.deps.idempotency.lock?.(action, scope.tenantId, "prepare", tx);
      const replay = await this.deps.idempotency.get(actionForActor, scope.tenantId, key, tx);
      if (replay) {
        const stored = replaySchema.parse(replay.body);
        if (stored.selection !== selection) {
          throw new ConflictError("This export key already belongs to a different bill selection");
        }
        return this.requireBatch(await this.deps.store.batch(scope, stored.batchId, tx));
      }

      const locked: Array<{
        id: string;
        bill: VendorBillAggregate | null;
        previous: Awaited<ReturnType<VendorBillExportStore["recentRow"]>>;
      }> = [];
      for (const id of billIds) {
        const bill = await this.deps.bills.findByIdForUpdate(
          scope.tenantId,
          id,
          scope.workspaceId,
          tx
        );
        const inWorkspace = bill?.workspaceId === scope.workspaceId;
        locked.push({
          id,
          bill: inWorkspace ? bill : null,
          previous: inWorkspace ? await this.deps.store.recentRow(scope, id, tx) : null,
        });
      }
      const batchId = digest([
        scope.tenantId,
        scope.workspaceId,
        locked.map(({ id, bill, previous }) => [
          id,
          bill?.updatedAt.toISOString() ?? null,
          previous?.row.rowId ?? null,
        ]),
      ]);
      const existing = await this.deps.store.batch(scope, batchId, tx);
      if (existing) {
        await this.deps.idempotency.store(
          actionForActor,
          scope.tenantId,
          key,
          { body: { selection, batchId } },
          tx
        );
        return existing;
      }

      const rows: VendorBillExportRow[] = [];
      const skipped: VendorBillExportBatch["skipped"] = [];
      for (const { id, bill, previous } of locked) {
        if (!bill) {
          skipped.push({ billId: id, reason: "UNAVAILABLE" });
          continue;
        }
        if (
          bill.status === "DRAFT" ||
          (bill.status === "VOID" && !previous) ||
          !bill.supplierPartyId ||
          !bill.currency
        ) {
          skipped.push({ billId: id, reason: "INCOMPLETE" });
          continue;
        }
        if (!bill.sourceFilename) {
          skipped.push({ billId: id, reason: "ORIGINAL_REQUIRED" });
          continue;
        }
        const snapshot = {
          billId: id,
          supplierId: bill.supplierPartyId,
          billNumber: bill.billNumber,
          billDate: bill.billDate,
          dueDate: bill.dueDate,
          currency: bill.currency,
          amountScale: bill.amountScale ?? 2,
          status: bill.status,
          originalName: bill.sourceFilename,
          accounted: Boolean(bill.postedJournalEntryId) && bill.status !== "VOID",
          originalMinor: bill.totals.totalCents,
          liabilityMinor: bill.status === "VOID" ? 0 : bill.totals.totalCents,
          settledMinor: bill.totals.paidCents,
          dueMinor: bill.status === "VOID" ? 0 : bill.totals.dueCents,
        } as const;
        const sourceDigest = digest(snapshot);
        if (previous?.row.sourceDigest === sourceDigest) {
          skipped.push({ billId: id, reason: "ALREADY_EXPORTED", batchId: previous.batchId });
          continue;
        }
        const replacesRowId = previous?.row.rowId ?? null;
        rows.push({
          ...snapshot,
          rowId: digest([scope.tenantId, scope.workspaceId, sourceDigest, replacesRowId]),
          sourceDigest,
          replacesRowId,
          replacesBatchId: previous?.batchId ?? null,
          revision: bill.updatedAt.toISOString(),
          liabilityChangeMinor: snapshot.liabilityMinor - (previous?.row.liabilityMinor ?? 0),
        });
      }
      const batch = VendorBillExportBatchSchema.parse({
        formatVersion: 1,
        id: batchId,
        workspaceId: scope.workspaceId,
        preparedBy: scope.userId,
        preparedAt: this.deps.clock.now().toISOString(),
        rows,
        skipped,
      });
      await this.deps.store.save(scope, batch, tx);
      await this.deps.idempotency.store(
        actionForActor,
        scope.tenantId,
        key,
        { body: { selection, batchId } },
        tx
      );
      const metadata = {
        workspaceId: scope.workspaceId,
        rowCount: rows.length,
        skippedCount: skipped.length,
      };
      await this.deps.audit.log(
        {
          tenantId: scope.tenantId,
          userId: scope.userId,
          action: "purchasing.bill-export.prepared",
          entityType: "VendorBillExport",
          entityId: batchId,
          metadata,
        },
        tx
      );
      await this.deps.outbox.enqueue(
        {
          tenantId: scope.tenantId,
          eventType: "purchasing.bill-export.prepared",
          payload: { batchId, ...metadata },
          dispatch: "outbox-only",
        },
        tx
      );
      return batch;
    });
  }

  async archive(scope: Actor, id: string) {
    const batch = this.requireBatch(await this.deps.store.batch(scope, id));
    if (!batch.rows.length) {
      throw new ValidationError("The batch has no exportable bills");
    }
    if (this.activeArchives >= 2) {
      throw new RateLimitError("Bill exports are busy. Try again shortly.");
    }
    this.activeArchives++;
    try {
      const archive = await this.buildArchive(scope, batch);
      await this.completeArchive(scope, batch);
      return archive;
    } finally {
      this.activeArchives--;
    }
  }

  private completeArchive(scope: Actor, batch: VendorBillExportBatch) {
    return this.deps.unitOfWork.withinTransaction(async (tx) => {
      await this.deps.idempotency.lock?.(exportAction(scope), scope.tenantId, "prepare", tx);
      if (await this.deps.store.isArchived(scope, batch.id, tx)) {
        return;
      }
      const newRows: VendorBillExportRow[] = [];
      for (const row of batch.rows) {
        const current = await this.deps.store.recentRow(scope, row.billId, tx);
        if (current?.row.rowId === row.rowId) {
          continue;
        }
        if ((current?.row.rowId ?? null) !== row.replacesRowId) {
          throw new ConflictError(
            "A bill was exported after this batch was prepared. Prepare a new batch."
          );
        }
        newRows.push(row);
      }
      await this.deps.store.complete(scope, batch.id, newRows, tx);
      await this.deps.audit.log(
        {
          tenantId: scope.tenantId,
          userId: scope.userId,
          action: "purchasing.bill-export.archive-generated",
          entityType: "VendorBillExport",
          entityId: batch.id,
          metadata: { workspaceId: scope.workspaceId, rowCount: batch.rows.length },
        },
        tx
      );
    });
  }

  private async buildArchive(scope: WorkspaceScope, batch: VendorBillExportBatch) {
    const entries: Record<string, Uint8Array> = {};
    const originals: Array<{ rowId: string; file: string; contentType: string; sha256: string }> =
      [];
    for (const row of batch.rows) {
      const original = await this.deps.documents
        .read({ ...scope, billId: row.billId }, MAX_INBOUND_ATTACHMENT_BYTES)
        .catch(() => null);
      const extension = original && fileExtensions[original.contentType];
      if (!original || !extension) {
        throw new ConflictError(
          `A private original is unavailable for bill ${row.billNumber ?? row.billId}. Restore it or prepare a batch without that bill.`,
          { billId: row.billId }
        );
      }
      const file = `originals/${row.rowId}.${extension}`;
      entries[file] = original.bytes;
      originals.push({
        rowId: row.rowId,
        file,
        contentType: original.contentType,
        sha256: createHash("sha256").update(original.bytes).digest("hex"),
      });
    }
    const fields = [
      "rowId",
      "replacesRowId",
      "replacesBatchId",
      "billId",
      "supplierId",
      "billNumber",
      "billDate",
      "dueDate",
      "currency",
      "amountScale",
      "status",
      "originalMinor",
      "liabilityMinor",
      "settledMinor",
      "dueMinor",
      "liabilityChangeMinor",
    ] as const;
    const csv = [
      fields.map(safeCsvCell).join(","),
      ...batch.rows.map((row) =>
        fields
          .map((field) => {
            const value = row[field];
            return typeof value === "number" ? String(value) : safeCsvCell(value ?? "");
          })
          .join(",")
      ),
    ].join("\r\n");
    entries["bills.csv"] = Buffer.from(`\ufeff${csv}\r\n`);
    entries["manifest.json"] = Buffer.from(`${JSON.stringify({ ...batch, originals }, null, 2)}\n`);
    return {
      filename: `vendor-bills-${batch.id.slice(0, 16)}.zip`,
      bytes: Buffer.from(zipSync(entries, { level: 0, mtime: new Date(1980, 0, 1) })),
    };
  }

  private requireBatch(batch: VendorBillExportBatch | null): VendorBillExportBatch {
    if (!batch) {
      throw new NotFoundError("Bill export batch not found");
    }
    return batch;
  }
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
