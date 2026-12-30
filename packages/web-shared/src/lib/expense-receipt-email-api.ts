import type {
  ExpenseReceiptDraft,
  ExpenseReceiptDraftFields,
  ExpenseReceiptEmailSettings,
  ListExpenseReceiptDrafts,
  UploadExpenseReceipt,
} from "@corely/contracts";
import { apiClient } from "./api-client";

const base = "/expense-receipts";
const draft = (id: string) => `${base}/${encodeURIComponent(id)}`;

export const expenseReceiptEmailApi = {
  settings: () => apiClient.get<ExpenseReceiptEmailSettings>(`${base}/settings`),
  enable: (enabled: boolean) =>
    apiClient.patch<ExpenseReceiptEmailSettings>(`${base}/settings`, { enabled }),
  makePersonal: () =>
    apiClient.post<ExpenseReceiptEmailSettings>(`${base}/settings/personal-address`, {}),
  list: (after?: string) =>
    apiClient.get<ListExpenseReceiptDrafts>(
      after ? `${base}?after=${encodeURIComponent(after)}` : base
    ),
  upload: (workspaceId: string, input: UploadExpenseReceipt) =>
    apiClient.request<ExpenseReceiptDraft>(
      base,
      {
        method: "POST",
        headers: { "X-Workspace-Id": workspaceId, "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
      { workspaceScope: "none", idempotencyKey: input.idempotencyKey }
    ),
  get: (id: string) => apiClient.get<ExpenseReceiptDraft>(draft(id)),
  requestSafetyReview: (id: string) =>
    apiClient.post<ExpenseReceiptDraft>(`${draft(id)}/spend-safety/request-review`, {}),
  original: (id: string) => apiClient.get<{ url: string }>(`${draft(id)}/original`),
  assign: (id: string, userId: string) =>
    apiClient.post<ExpenseReceiptDraft>(`${draft(id)}/assignment`, { userId }),
  update: (id: string, fields: ExpenseReceiptDraftFields, submit: boolean) =>
    apiClient.patch<ExpenseReceiptDraft>(draft(id), { ...fields, submit }),
};
