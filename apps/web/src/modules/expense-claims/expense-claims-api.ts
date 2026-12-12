import {
  ExpenseClaimOptionsSchema,
  ExpenseClaimPageSchema,
  ExpenseClaimReviewSettingsSchema,
  ExpenseClaimSchema,
  type DecideExpenseClaim,
  type ExpenseClaimDraft,
  type ExpenseClaimReviewSettingsInput,
  type ExpenseClaimStatus,
} from "@corely/contracts";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { z } from "zod";

const root = "/expense-claims";
const path = (id: string) => `${root}/${encodeURIComponent(id)}`;
const linkSchema = z.object({
  url: z
    .string()
    .url()
    .refine((value) => /^https?:\/\//i.test(value)),
});

export type ClaimView = "own" | "review";

export function createClaimsClient(workspaceId: string) {
  const get = (endpoint: string, signal?: AbortSignal) =>
    apiClient.request(
      endpoint,
      { method: "GET", headers: { "X-Workspace-Id": workspaceId } },
      { workspaceScope: "none", signal }
    );
  const send = (
    endpoint: string,
    method: "POST" | "PUT" | "PATCH" | "DELETE",
    body: unknown,
    idempotencyKey: string
  ) =>
    apiClient.request(
      endpoint,
      {
        method,
        headers: { "X-Workspace-Id": workspaceId, "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      { workspaceScope: "none", idempotencyKey }
    );
  const write = async (...command: Parameters<typeof send>) =>
    ExpenseClaimSchema.parse(await send(...command));

  return {
    async list(
      view: ClaimView,
      page: number,
      status: ExpenseClaimStatus | undefined,
      signal?: AbortSignal
    ) {
      const query = new URLSearchParams({ view, page: String(page) });
      if (status) {
        query.set("status", status);
      }
      return ExpenseClaimPageSchema.parse(await get(`${root}?${query}`, signal));
    },
    async get(id: string, signal?: AbortSignal) {
      return ExpenseClaimSchema.parse(await get(path(id), signal));
    },
    async options(signal?: AbortSignal) {
      return ExpenseClaimOptionsSchema.parse(await get(`${root}/options`, signal));
    },
    create: (draft: ExpenseClaimDraft, key: string) => write(root, "POST", { draft }, key),
    save: (id: string, version: number, draft: ExpenseClaimDraft, key: string) =>
      write(path(id), "PATCH", { version, draft }, key),
    transition: (
      id: string,
      command: "submit" | "recall" | "withdraw",
      version: number,
      key: string
    ) => write(`${path(id)}/${command}`, "POST", { version }, key),
    decide: (id: string, decision: DecideExpenseClaim, key: string) =>
      write(`${path(id)}/decision`, "POST", decision, key),
    async reviewSettings(signal?: AbortSignal) {
      return ExpenseClaimReviewSettingsSchema.parse(await get(`${root}/review-settings`, signal));
    },
    async saveReviewSettings(input: ExpenseClaimReviewSettingsInput, key: string) {
      return ExpenseClaimReviewSettingsSchema.parse(
        await send(`${root}/review-settings`, "PUT", input, key)
      );
    },
    attach: (id: string, version: number, file: File, base64: string, key: string) =>
      write(
        `${path(id)}/receipts`,
        "POST",
        { version, name: file.name, mediaType: file.type, base64 },
        key
      ),
    removeReceipt: (id: string, version: number, receiptId: string, key: string) =>
      write(
        `${path(id)}/receipts/${encodeURIComponent(receiptId)}?version=${version}`,
        "DELETE",
        undefined,
        key
      ),
    async receiptLink(id: string, receiptId: string) {
      return linkSchema.parse(
        await get(`${path(id)}/receipts/${encodeURIComponent(receiptId)}/download`)
      ).url;
    },
  };
}

export type ClaimsClient = ReturnType<typeof createClaimsClient>;
