import {
  PaymentBatchCandidatesSchema,
  PaymentBatchDetailSchema,
  PaymentBatchHistorySchema,
  PaymentBatchPreviewSchema,
  PaymentBatchReconciliationSchema,
  PaymentEvidenceDownloadSchema,
  PaymentReconciliationResultSchema,
  type ReconcilePaymentBatch,
  type PaymentBatchSelection,
  type PaymentBatchSource,
  type PaymentBatchSourceKind,
} from "@corely/contracts";
import { apiClient } from "@corely/web-shared/lib/api-client";

const root = "/finance/payment-batches";
const path = (batchId: string) => `${root}/${encodeURIComponent(batchId)}`;

export function paymentBatchesClient(workspaceId: string) {
  const headers = { "X-Workspace-Id": workspaceId };
  const get = (endpoint: string, signal?: AbortSignal) =>
    apiClient.request(endpoint, { method: "GET", headers }, { workspaceScope: "none", signal });
  const write = (endpoint: string, method: "POST" | "PATCH", body: unknown, key?: string) =>
    apiClient.request(
      endpoint,
      {
        method,
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      { workspaceScope: "none", idempotencyKey: key }
    );

  return {
    async history(cursor?: string, signal?: AbortSignal) {
      return PaymentBatchHistorySchema.parse(
        await get(cursor ? `${root}?cursor=${encodeURIComponent(cursor)}` : root, signal)
      );
    },
    async candidates(source: PaymentBatchSourceKind, cursor?: string, signal?: AbortSignal) {
      const query = new URLSearchParams({ source, ...(cursor ? { cursor } : {}) });
      return PaymentBatchCandidatesSchema.parse(await get(`${root}/candidates?${query}`, signal));
    },
    async get(batchId: string, signal?: AbortSignal) {
      return PaymentBatchDetailSchema.parse(await get(path(batchId), signal));
    },
    async reconciliation(batchId: string, signal?: AbortSignal) {
      return PaymentBatchReconciliationSchema.parse(
        await get(`${path(batchId)}/reconciliation`, signal)
      );
    },
    async reconcile(batchId: string, input: ReconcilePaymentBatch, key: string) {
      return PaymentReconciliationResultSchema.parse(
        await write(`${path(batchId)}/reconciliation`, "POST", input, key)
      );
    },
    async evidenceDownload(
      batchId: string,
      source: PaymentBatchSource,
      paymentId: string,
      fileId: string
    ) {
      const location = `${path(batchId)}/reconciliation/${source.kind}/${encodeURIComponent(source.id)}/evidence/${encodeURIComponent(paymentId)}/files/${encodeURIComponent(fileId)}`;
      return PaymentEvidenceDownloadSchema.parse(await get(location));
    },
    async preview(sources: PaymentBatchSource[], batchId?: string) {
      return PaymentBatchPreviewSchema.parse(
        await write(`${root}/preview`, "POST", { sources, batchId })
      );
    },
    async create(lines: PaymentBatchSelection[], key: string) {
      return PaymentBatchDetailSchema.parse(await write(root, "POST", { lines }, key));
    },
    async update(batchId: string, version: number, lines: PaymentBatchSelection[], key: string) {
      return PaymentBatchDetailSchema.parse(
        await write(path(batchId), "PATCH", { version, lines }, key)
      );
    },
    async reopen(batchId: string, version: number, key: string) {
      return PaymentBatchDetailSchema.parse(
        await write(`${path(batchId)}/reopen`, "POST", { version }, key)
      );
    },
    async cancel(batchId: string, version: number, reason: string, key: string) {
      return PaymentBatchDetailSchema.parse(
        await write(`${path(batchId)}/cancel`, "POST", { version, reason }, key)
      );
    },
  };
}

export type PaymentBatchesClient = ReturnType<typeof paymentBatchesClient>;
