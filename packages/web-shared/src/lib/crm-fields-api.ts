import { CrmFieldSnapshotSchema, type CrmFieldTarget, type SetCrmFields } from "@corely/contracts";
import { apiClient } from "./api-client";
const path = (target: CrmFieldTarget) =>
  "/crm/custom-fields/" + target.type + "/" + encodeURIComponent(target.id);
export const crmFieldsApi = {
  async get(target: CrmFieldTarget, signal?: AbortSignal) {
    return CrmFieldSnapshotSchema.parse(
      await apiClient.request<unknown>(path(target), { method: "GET" }, { signal })
    );
  },
  async set(target: CrmFieldTarget, input: SetCrmFields, signal?: AbortSignal) {
    return CrmFieldSnapshotSchema.parse(
      await apiClient.request<unknown>(
        path(target),
        { method: "PUT", body: JSON.stringify(input) },
        { signal }
      )
    );
  },
};
