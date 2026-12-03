import {
  IdentityDuplicatesSchema,
  IdentityMergePreviewSchema,
  IdentityMergeResultSchema,
  type MergeIdentities,
  CrmIdentityPageSchema,
  PartyDtoSchema,
  PartyEmployerSchema,
  type CreateCustomerInput,
  type ListCrmIdentities,
  type PartyEmployment,
  type UpdateCustomerInput,
} from "@corely/contracts";
import { apiClient } from "./api-client";

export const crmIdentitiesApi = {
  async duplicates(id: string) {
    return IdentityDuplicatesSchema.parse(
      await apiClient.get<unknown>(`/crm/identities/${encodeURIComponent(id)}/duplicates`)
    );
  },
  async previewMerge(id: string, targetId: string) {
    return IdentityMergePreviewSchema.parse(
      await apiClient.get<unknown>(
        `/crm/identities/${encodeURIComponent(id)}/merge-preview/${encodeURIComponent(targetId)}`
      )
    );
  },
  async merge(id: string, input: MergeIdentities) {
    return IdentityMergeResultSchema.parse(
      await apiClient.post<unknown>(`/crm/identities/${encodeURIComponent(id)}/merge`, input)
    );
  },
  async list(input: ListCrmIdentities) {
    const query = new URLSearchParams({
      kind: input.kind,
      pageSize: String(input.pageSize),
      includeArchived: String(input.includeArchived ?? false),
    });
    if (input.q) {
      query.set("q", input.q);
    }
    if (input.cursor) {
      query.set("cursor", input.cursor);
    }
    return CrmIdentityPageSchema.parse(await apiClient.get<unknown>(`/crm/identities?${query}`));
  },
  async get(id: string) {
    return PartyDtoSchema.parse(
      await apiClient.get<unknown>(`/crm/identities/${encodeURIComponent(id)}`)
    );
  },
  async create(input: CreateCustomerInput, idempotencyKey: string) {
    return PartyDtoSchema.parse(
      await apiClient.post<unknown>("/crm/identities", input, { idempotencyKey })
    );
  },
  async update(id: string, patch: UpdateCustomerInput["patch"]) {
    return PartyDtoSchema.parse(
      await apiClient.patch<unknown>(`/crm/identities/${encodeURIComponent(id)}`, patch)
    );
  },
  async archive(id: string, restore: boolean) {
    return PartyDtoSchema.parse(
      await apiClient.post<unknown>(
        `/crm/identities/${encodeURIComponent(id)}/${restore ? "restore" : "archive"}`,
        {}
      )
    );
  },
  async company(id: string) {
    return PartyEmployerSchema.parse(
      await apiClient.get<unknown>(`/crm/identities/${encodeURIComponent(id)}/company`)
    );
  },
  async setCompany(id: string, input: PartyEmployment) {
    await apiClient.put(`/crm/identities/${encodeURIComponent(id)}/company`, input);
  },
};
