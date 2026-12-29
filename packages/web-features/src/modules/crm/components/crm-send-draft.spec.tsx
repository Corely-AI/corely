import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@corely/api-client";
import { CrmSendDraft } from "./crm-send-draft";

const api = vi.hoisted(() => ({ list: vi.fn(), reviewDraft: vi.fn(), sendDraft: vi.fn() }));

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@corely/web-shared/lib/crm-mail-api", () => ({ crmMailApi: api }));
vi.mock("@corely/web-shared/shared/lib/permissions", () => ({ hasPermission: () => true }));
vi.mock("../hooks/use-crm-favorites", () => ({
  useCrmSearchScope: () => ({ permissions: {}, key: (...parts: string[]) => parts }),
}));

async function openDraft(onSent = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CrmSendDraft draftId="draft-1" onSent={onSent} />
    </QueryClientProvider>
  );
  fireEvent.click(screen.getByRole("button", { name: "crm.mail.sendDraft" }));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.click(await dialog.findByRole("button", { name: "crm.mail.review" }));
  return dialog;
}

describe("Send saved email draft", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.list.mockResolvedValue({
      items: [{ id: "mailbox-1", address: "sales@example.test", canSend: true }],
    });
  });

  it("shows the saved envelope and sends only after approval", async () => {
    api.reviewDraft.mockResolvedValue({
      from: "sales@example.test",
      to: ["coach@example.test"],
      cc: [],
      subject: "Saved subject",
      text: "Saved message",
      idempotencyKey: "review-key",
      receipt: { state: "PREPARED", version: 1, canRetry: true },
    });
    api.sendDraft.mockResolvedValue({});
    const onSent = vi.fn();
    const dialog = await openDraft(onSent);
    expect(await dialog.findByText("Saved message")).toBeVisible();
    expect(dialog.getByText("coach@example.test")).toBeVisible();
    expect(api.sendDraft).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "crm.mail.approveSend" }));
    await waitFor(() => {
      expect(api.sendDraft).toHaveBeenCalledWith("mailbox-1", "draft-1", {
        approved: true,
        idempotencyKey: "review-key",
        expectedReceiptVersion: 1,
      });
      expect(onSent).toHaveBeenCalledOnce();
    });
  });

  it("shows the permission error without offering to approve a send", async () => {
    api.reviewDraft.mockRejectedValue(
      new ApiError({
        message: "Email permission is off or missing for a draft recipient",
        detail: "Email permission is off or missing for a draft recipient",
        status: 403,
        code: "Forbidden",
      })
    );
    const dialog = await openDraft();
    expect(await dialog.findByRole("alert")).toHaveTextContent(
      "Email permission is off or missing"
    );
    expect(dialog.queryByRole("button", { name: "crm.mail.approveSend" })).toBeNull();
    expect(api.sendDraft).not.toHaveBeenCalled();
  });

  it("can finish recording from a receipt-only review", async () => {
    api.reviewDraft.mockResolvedValue({
      idempotencyKey: "review-key",
      receipt: { state: "ACCEPTED", version: 3, canRetry: true },
    });
    api.sendDraft.mockResolvedValue({ state: "RECORDED", version: 4, canRetry: false });
    const onSent = vi.fn();
    const dialog = await openDraft(onSent);
    const finish = await dialog.findByRole("button", { name: "crm.mail.finishRecording" });
    expect(dialog.queryByText("crm.mail.to")).not.toBeInTheDocument();
    fireEvent.click(finish);
    await waitFor(() => {
      expect(api.sendDraft).toHaveBeenCalledWith("mailbox-1", "draft-1", {
        approved: true,
        idempotencyKey: "review-key",
        expectedReceiptVersion: 3,
      });
      expect(onSent).toHaveBeenCalledOnce();
    });
  });
});
