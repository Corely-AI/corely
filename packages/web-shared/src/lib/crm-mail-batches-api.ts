import {
  CrmMailBatchListSchema,
  CrmMailBatchPreviewSchema,
  CrmMailBatchSchema,
  type CreateCrmMailBatchInput,
  type PreviewCrmMailBatch,
  type SendCrmMailBatch,
} from "@corely/contracts";
import { apiClient } from "./api-client";

const path = (id: string) => "/crm/mail-batches/" + encodeURIComponent(id);

/** Batch email to a saved segment: draft, preview, approve and send, then report. */
export const crmMailBatchesApi = {
  async list() {
    return CrmMailBatchListSchema.parse(await apiClient.get<unknown>("/crm/mail-batches"));
  },
  async get(id: string) {
    return CrmMailBatchSchema.parse(await apiClient.get<unknown>(path(id)));
  },
  async create(input: CreateCrmMailBatchInput) {
    return CrmMailBatchSchema.parse(await apiClient.post<unknown>("/crm/mail-batches", input));
  },
  async preview(id: string, input: PreviewCrmMailBatch = {}) {
    return CrmMailBatchPreviewSchema.parse(
      await apiClient.post<unknown>(path(id) + "/preview", input)
    );
  },
  async send(id: string, input: SendCrmMailBatch) {
    return CrmMailBatchSchema.parse(await apiClient.post<unknown>(path(id) + "/send", input));
  },
  async cancel(id: string, idempotencyKey: string) {
    return CrmMailBatchSchema.parse(
      await apiClient.post<unknown>(path(id) + "/cancel", { idempotencyKey })
    );
  },
};
