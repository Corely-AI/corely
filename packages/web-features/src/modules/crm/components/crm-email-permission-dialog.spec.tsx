import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type * as AudienceHooks from "../hooks/use-crm-audience";
import type { CrmEmailPermission } from "@corely/contracts";
import { CrmEmailPermissionDialog } from "./crm-email-permission-dialog";

const setMock = vi.fn();

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));

vi.mock("@corely/web-shared/lib/crm-audience-api", () => ({
  crmAudienceApi: { setEmailPermission: (...args: unknown[]) => setMock(...args) },
}));

vi.mock("../hooks/use-crm-audience", async (importOriginal) => ({
  ...(await importOriginal<typeof AudienceHooks>()),
  useCrmAudience: () => ({ key: (...parts: unknown[]) => ["crm-audience", ...parts] }),
}));

const current: CrmEmailPermission = {
  partyId: "party-1",
  basis: "NONE",
  source: "Import",
  grantedAt: null,
  reason: null,
  recordedAt: null,
  recordedByUserId: null,
};

describe("CrmEmailPermissionDialog", () => {
  it("requires a reason before saving and sends it with an idempotency key", async () => {
    setMock.mockResolvedValue({ ...current, basis: "NONE", reason: "Asked by phone" });
    const onClose = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CrmEmailPermissionDialog partyId="party-1" current={current} onClose={onClose} />
      </QueryClientProvider>
    );

    const save = screen.getByRole("button", { name: "common.save" });
    expect(save).toBeDisabled();

    const reason = screen.getByLabelText("crm.audience.permission.reason");
    fireEvent.change(reason, { target: { value: "ok" } });
    expect(save).toBeDisabled();

    fireEvent.change(reason, { target: { value: "Asked by phone" } });
    expect(save).toBeEnabled();
    fireEvent.click(save);

    await waitFor(() => expect(setMock).toHaveBeenCalledTimes(1));
    expect(setMock).toHaveBeenCalledWith("party-1", {
      basis: "NONE",
      source: "Import",
      reason: "Asked by phone",
      idempotencyKey: expect.any(String),
    });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
