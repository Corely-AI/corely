import React from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { CrmOperationalTools } from "@corely/contracts";
import { CrmOperationalToolRenderer } from "./crm-operational-tool-renderer";
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));
const proposal = {
  action: "createCrmFollowUp",
  proposalId: "00000000-0000-4000-8000-000000000001",
  dealId: "deal-a",
  title: "Harbor renewal",
  subject: "Call tomorrow",
  dueAt: "2099-12-10T12:00:00.000Z",
  retrievedAt: "2099-12-04T10:00:00.000Z",
  expiresAt: "2099-12-04T10:10:00.000Z",
  proof: "a".repeat(64),
  sourceVersion: "b".repeat(64),
};
describe("CRM assistant action review", () => {
  it("shows exact task and freshness, sends only the stored approval ID and keeps proof out of the DOM", async () => {
    const respond = vi.fn();
    const view = render(
      <MemoryRouter>
        <CrmOperationalToolRenderer
          toolName={CrmOperationalTools.apply}
          state="approval-requested"
          input={proposal}
          approval={{ id: "server-approval" }}
          addToolApprovalResponse={respond}
        />
      </MemoryRouter>
    );
    expect(screen.getByText(proposal.title)).toBeVisible();
    expect(screen.getByText(proposal.subject)).toBeVisible();
    expect(screen.getByText("crm.reports.expiresAt")).toBeVisible();
    expect(view.container.textContent).not.toContain(proposal.proof);
    expect(view.container.textContent).not.toContain(proposal.sourceVersion);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "crm.reports.apply" }));
    });
    expect(respond).toHaveBeenCalledWith({ id: "server-approval", approved: true });
  });
  it("does not offer an apply action for malformed or expired proposals", () => {
    const view = render(
      <MemoryRouter>
        <CrmOperationalToolRenderer
          toolName={CrmOperationalTools.apply}
          state="approval-requested"
          input={{ ...proposal, proof: "invalid" }}
          approval={{ id: "a" }}
        />
      </MemoryRouter>
    );
    expect(screen.queryByRole("button", { name: "crm.reports.apply" })).toBeNull();
    view.rerender(
      <MemoryRouter>
        <CrmOperationalToolRenderer
          toolName={CrmOperationalTools.apply}
          state="approval-requested"
          input={{ ...proposal, expiresAt: "2000-01-01T00:00:00.000Z" }}
          approval={{ id: "a" }}
          addToolApprovalResponse={vi.fn()}
        />
      </MemoryRouter>
    );
    expect(screen.getByRole("button", { name: "crm.reports.apply" })).toBeDisabled();
  });
});
