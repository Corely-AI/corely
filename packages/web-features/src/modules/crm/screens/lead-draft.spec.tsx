import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { it, expect, vi } from "vitest";
import LeadDetailPage from "./LeadDetailPage";
import NewLeadPage from "./NewLeadPage";
const api = vi.hoisted(() => ({
  getLead: vi.fn(),
  updateLeadLinks: vi.fn(),
  createLead: vi.fn(),
  read: false,
}));
vi.mock("@corely/web-shared/lib/crm-api", () => ({ crmApi: api }));
vi.mock("@corely/web-shared/lib/crm-identities-api", () => ({
  crmIdentitiesApi: { get: async (id: string) => ({ id, displayName: id }) },
}));
vi.mock("@corely/web-shared/shared/lib/permissions", () => ({
  useEffectivePermissions: () => ({ data: { permissions: {} } }),
  hasPermission: (_: unknown, key: string) => key !== "party.customers.read" || api.read,
}));
vi.mock("../hooks/use-crm-identities", () => ({
  useCrmIdentityContext: () => ({
    key: (...args: unknown[]) => args,
    canManage: true,
    invalidate: vi.fn(),
  }),
}));
vi.mock("../components/crm-custom-fields", () => ({ CrmCustomFields: () => null }));
vi.mock("../components/SequenceEnrollmentCard", () => ({ SequenceEnrollmentCard: () => null }));
vi.mock("../components/crm-party-timeline", () => ({ CrmPartyTimeline: () => null }));
vi.mock("../components/lead-conversion-dialog", () => ({
  LeadConversionDialog: () => null,
  ConvertedLeadLinks: () => null,
}));
vi.mock("@corely/web-shared/shared/crud", () => ({
  PageLayout: "main",
  PageHeader: ({ title, actions }: { title: string; actions: React.ReactNode }) => (
    <>
      <h1>{title}</h1>
      {actions}
    </>
  ),
}));
function mount(newLead = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/crm/leads/l"]}>
        <Routes>
          <Route path="/crm/leads/:id" element={newLead ? <NewLeadPage /> : <LeadDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(tree());
  return { client, refresh: () => view.rerender(tree()) };
}
it("reloads masked links on grant and pins unsaved edits to the original version", async () => {
  api.read = false;
  const lead = { id: "l", status: "NEW", title: "Original", linkVersion: 1 };
  api.getLead
    .mockResolvedValueOnce(lead)
    .mockResolvedValue({ ...lead, personId: "Mira", companyId: "Canal" });
  const { client, refresh } = mount();
  await screen.findByText("Original");
  api.read = true;
  refresh();
  await screen.findByText("Mira");
  await screen.findByText("Canal");
  fireEvent.change(screen.getByDisplayValue("Original"), { target: { value: "Local" } });
  api.getLead.mockResolvedValue({ ...lead, title: "Remote", linkVersion: 2 });
  await client.invalidateQueries({ queryKey: ["lead"] });
  await screen.findByText("Remote");
  expect(screen.getByDisplayValue("Local")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(api.updateLeadLinks).toHaveBeenCalledWith("l", {
      title: "Local",
      linkVersion: 1,
      idempotencyKey: expect.any(String),
    })
  );
});
it("locks contact creation and intake during submission", async () => {
  api.read = true;
  api.createLead.mockReturnValue(new Promise(() => {}));
  mount(true);
  fireEvent.change(screen.getByTestId("crm-lead-first-name"), { target: { value: "Mira" } });
  const create = screen.getByRole("button", { name: /Create person.*Mira/ });
  expect(create).toBeEnabled();
  fireEvent.click(screen.getByTestId("crm-lead-save"));
  await waitFor(() => expect(create).toBeDisabled());
  expect(screen.getByTestId("crm-lead-first-name")).toBeDisabled();
  expect(screen.getByLabelText("Person")).toBeDisabled();
});
