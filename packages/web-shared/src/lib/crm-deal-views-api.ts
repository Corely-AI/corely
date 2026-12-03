import {
  DealSavedViewSchema,
  type SaveDealView,
  type DeleteDealView,
  type DealSavedView,
} from "@corely/contracts";
import { apiClient } from "./api-client";

export const crmDealViewsApi = {
  async list(): Promise<DealSavedView[]> {
    const response = await apiClient.get<{ items: unknown[] }>("/crm/deal-views");
    return DealSavedViewSchema.array().parse(response.items);
  },
  async save(input: SaveDealView): Promise<DealSavedView> {
    return DealSavedViewSchema.parse(await apiClient.post<unknown>("/crm/deal-views", input));
  },
  async remove(id: string, input: DeleteDealView): Promise<void> {
    await apiClient.request(
      `/crm/deal-views/${id}`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
      { parseJson: false }
    );
  },
};
