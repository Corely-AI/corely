import { z } from "zod";
import {
  CrmExportJobSchema,
  CrmExportMetadataSchema,
  type CrmRecordKind,
  type CreateCrmExport,
} from "@corely/contracts";
import { apiClient } from "./api-client";
const path = (id: string) => "/crm/exports/" + encodeURIComponent(id);
const listSchema = z.object({ items: z.array(CrmExportJobSchema).max(40) });
export const crmExportsApi = {
  async list() {
    return listSchema.parse(await apiClient.get<unknown>("/crm/exports"));
  },
  async get(id: string) {
    return CrmExportJobSchema.parse(await apiClient.get<unknown>(path(id)));
  },
  async metadata(object: CrmRecordKind) {
    return CrmExportMetadataSchema.parse(
      await apiClient.get<unknown>("/crm/exports/metadata/" + object)
    );
  },
  async create(input: CreateCrmExport) {
    return CrmExportJobSchema.parse(await apiClient.post<unknown>("/crm/exports", input));
  },
  async resume(id: string, idempotencyKey: string) {
    return CrmExportJobSchema.parse(
      await apiClient.post<unknown>(path(id) + "/resume", { idempotencyKey })
    );
  },
  async cancel(id: string, idempotencyKey: string) {
    return CrmExportJobSchema.parse(
      await apiClient.post<unknown>(path(id) + "/cancel", { idempotencyKey })
    );
  },
  download(id: string) {
    return apiClient.getBlob(path(id) + "/download");
  },
};
