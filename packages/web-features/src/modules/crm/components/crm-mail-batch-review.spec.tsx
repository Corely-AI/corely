import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HttpError } from "@corely/api-client";
import type * as AudienceHooks from "../hooks/use-crm-audience";
import type { CrmMailBatch, CrmMailBatchPreview } from "@corely/contracts";
import { CrmMailBatchReview } from "./crm-mail-batch-review";

const previewMock = vi.fn();
const sendMock = vi.fn();

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

vi.mock("@corely/web-shared/lib/crm-mail-batches-api", () => ({
  crmMailBatchesApi: {
    preview: (...args: unknown[]) => previewMock(...args),
    send: (...args: unknown[]) => sendMock(...args),
  },
}));

vi.mock("../hooks/use-crm-audience", async (importOriginal) => ({
  ...(await importOriginal<typeof AudienceHooks>()),
  useCrmAudience: () => ({ key: (...parts: unknown[]) => ["crm-audience", ...parts] }),
}));

const counts = {
  recipients: 0,
  pending: 0,
  sent: 0,
  delivered: 0,
  failed: 0,
  bounced: 0,
  complained: 0,
  unsubscribed: 0,
  skippedSuppressed: 0,
  skippedNotPermitted: 0,
  skippedNoEmail: 0,
  canceled: 0,
};
const batch: CrmMailBatch = {
  id: "batch-1",
  mailboxId: "mailbox-1",
  segmentId: "segment-1",
  segmentName: "VIP",
  subject: "Hello {{firstName}}",
  text: "Hi {{firstName|there}}",
  html: null,
  status: "DRAFT",
  ratePerMinute: 30,
  counts,
  createdByUserId: "user-1",
  approvedByUserId: null,
  approvedAt: null,
  completedAt: null,
  createdAt: "2026-12-19T10:00:00.000Z",
  updatedAt: "2026-12-19T10:00:00.000Z",
};
const preview: CrmMailBatchPreview = {
  audienceFingerprint: "a".repeat(64),
  batch,
  audience: { total: 8, emailable: 5, noEmail: 1, notPermitted: 1, suppressed: 1 },
  sample: {
    partyId: "p1",
    to: "ann@example.com",
    subject: "Hello Ann",
    text: "Hi Ann",
    html: null,
  },
};

const renderReview = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}
    >
      <CrmMailBatchReview batch={batch} />
    </QueryClientProvider>
  );

describe("CrmMailBatchReview", () => {
  beforeEach(() => {
    previewMock.mockReset();
    sendMock.mockReset();
  });

  it("requires a preview before approval and sends the reviewed audience fingerprint", async () => {
    previewMock.mockResolvedValue(preview);
    sendMock.mockResolvedValue({ ...batch, status: "APPROVED" });
    renderReview();

    const approve = screen.getByRole("button", { name: "crm.mailBatches.approve" });
    expect(approve).toBeDisabled();
    expect(sendMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "crm.mailBatches.preview" }));
    expect(await screen.findByText("Hello Ann")).toBeInTheDocument();
    await waitFor(() => expect(approve).toBeEnabled());

    fireEvent.click(approve);
    expect(await screen.findByText("crm.mailBatches.confirmTitle")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "crm.mailBatches.approveSend" }));

    await waitFor(() => expect(sendMock).toHaveBeenCalledTimes(1));
    expect(sendMock).toHaveBeenCalledWith("batch-1", {
      approved: true,
      audienceFingerprint: preview.audienceFingerprint,
      idempotencyKey: expect.any(String),
    });
  });

  it("asks for a new preview when the audience changed before sending", async () => {
    previewMock.mockResolvedValue(preview);
    sendMock.mockRejectedValue(
      new HttpError("Conflict", 409, {
        type: "about:blank",
        title: "Conflict",
        status: 409,
        detail: "The segment changed since the preview",
      })
    );
    renderReview();

    fireEvent.click(screen.getByRole("button", { name: "crm.mailBatches.preview" }));
    const approve = screen.getByRole("button", { name: "crm.mailBatches.approve" });
    await waitFor(() => expect(approve).toBeEnabled());
    fireEvent.click(approve);
    fireEvent.click(await screen.findByRole("button", { name: "crm.mailBatches.approveSend" }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "crm.mailBatches.approve" })).toBeDisabled()
    );
    expect(screen.getByRole("button", { name: "crm.mailBatches.preview" })).toBeEnabled();
  });
});
