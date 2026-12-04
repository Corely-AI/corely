import {
  CrmImportJobSchema,
  CrmImportListSchema,
  CrmImportMetadataSchema,
  CrmImportRowsSchema,
  type CrmImportUpload,
  type CrmImportConfigure,
  type CrmImportConfirm,
  type CrmImportDestination,
} from "@corely/contracts";
import { apiClient } from "./api-client";
const path = (id: string) => "/crm/imports/" + encodeURIComponent(id);
export const crmImportsApi = {
  async list() {
    return CrmImportListSchema.parse(await apiClient.get<unknown>("/crm/imports"));
  },
  async get(id: string) {
    return CrmImportJobSchema.parse(await apiClient.get<unknown>(path(id)));
  },
  async metadata(destination: CrmImportDestination) {
    return CrmImportMetadataSchema.parse(
      await apiClient.get<unknown>("/crm/imports/metadata/" + destination)
    );
  },
  async rows(id: string, offset: number) {
    return CrmImportRowsSchema.parse(
      await apiClient.get<unknown>(path(id) + "/rows?offset=" + offset)
    );
  },
  async upload(input: CrmImportUpload) {
    return CrmImportJobSchema.parse(await apiClient.post<unknown>("/crm/imports", input));
  },
  async preview(id: string, input: CrmImportConfigure) {
    return CrmImportJobSchema.parse(await apiClient.post<unknown>(path(id) + "/preview", input));
  },
  async confirm(id: string, input: CrmImportConfirm) {
    return CrmImportJobSchema.parse(await apiClient.post<unknown>(path(id) + "/confirm", input));
  },
  async resume(id: string, idempotencyKey: string) {
    return CrmImportJobSchema.parse(
      await apiClient.post<unknown>(path(id) + "/resume", { confirmed: true, idempotencyKey })
    );
  },
  async cancel(id: string, idempotencyKey: string) {
    return CrmImportJobSchema.parse(
      await apiClient.post<unknown>(path(id) + "/cancel", { confirmed: true, idempotencyKey })
    );
  },
  errors(id: string) {
    return apiClient.getBlob(path(id) + "/errors");
  },
};
