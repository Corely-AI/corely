import { HttpError } from "@corely/api-client";
import type { PartyDto } from "@corely/contracts";
import { CrmIdentityDetail } from "@corely/web-features/modules/crm/components/crm-identity-detail";
import { CrmIdentityForm } from "@corely/web-features/modules/crm/components/crm-identity-form";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "@corely/web-shared/shared/i18n";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { api, key } = vi.hoisted(() => ({
  api: { get: vi.fn(), update: vi.fn(), list: vi.fn(), company: vi.fn(), setCompany: vi.fn() },
  key: (...parts: unknown[]) => ["crm-identities", ...parts],
}));

vi.mock("@corely/web-shared/lib/crm-identities-api", () => ({ crmIdentitiesApi: api }));
// These tests isolate identity edits from the outreach link and the sales, timeline, coaching,
// and custom field panels.
vi.mock("@corely/web-features/modules/crm/components/crm-outreach-link", () => ({
  CrmOutreachLink: () => null,
}));
vi.mock("@corely/web-features/modules/crm/components/crm-sales-history", () => ({
  CrmSalesHistory: () => null,
}));
vi.mock("@corely/web-features/modules/crm/components/crm-party-timeline", () => ({
  CrmPartyTimeline: () => null,
}));
vi.mock("@corely/web-features/modules/crm/components/crm-coaching-history", () => ({
  CrmCoachingHistory: () => null,
}));
vi.mock("@corely/web-features/modules/crm/components/crm-custom-fields", () => ({
  CrmCustomFields: () => null,
}));
vi.mock("@corely/web-features/modules/crm/components/crm-email-permission", () => ({
  CrmEmailPermissionCard: () => null,
}));
vi.mock("@corely/web-features/modules/crm/hooks/use-crm-identities", () => ({
  useCrmIdentityContext: () => ({ key, canManage: true, invalidate: vi.fn() }),
}));

function person(id: string, displayName: string): PartyDto {
  return {
    id,
    displayName,
    tenantId: "tenant",
    kind: "INDIVIDUAL",
    email: "old@example.test",
    phone: "123456",
    roles: ["CONTACT"],
    vatId: null,
    notes: null,
    tags: [],
    lifecycleStatus: "ACTIVE",
    archivedAt: null,
    createdAt: "2026-12-03T00:00:00.000Z",
    updatedAt: "2026-12-03T00:00:00.000Z",
  };
}

async function chooseCompany(user: ReturnType<typeof userEvent.setup>, name: string) {
  const select = await screen.findByRole("combobox", { name: "Company" });
  act(() => select.focus());
  await user.keyboard("{ArrowDown}");
  const option = await screen.findByRole("option", { name });
  act(() => option.focus());
  await user.keyboard("{Enter}");
}

function renderDirectory(path: string, initialData?: (client: QueryClient) => void) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  initialData?.(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Link to="/crm/contacts/second">Open second person</Link>
        <Routes>
          <Route path="/crm/contacts/:id" element={<CrmIdentityDetail kind="INDIVIDUAL" />} />
          <Route path="/crm/contacts/:id/edit" element={<CrmIdentityForm kind="INDIVIDUAL" />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return client;
}

describe("CRM identity screens", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.resetAllMocks();
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    });
    sessionStorage.clear();
    api.list.mockResolvedValue({ items: [{ id: "company", displayName: "Canal Books" }] });
    api.company.mockResolvedValue({ companies: [] });
  });

  it("drops the unsaved company selection when switching between cached people", async () => {
    const user = userEvent.setup();
    renderDirectory("/crm/contacts/first", (client) => {
      client.setQueryData(key("detail", "first"), person("first", "First person"));
      client.setQueryData(key("detail", "second"), person("second", "Second person"));
      client.setQueryData(key("company", "first"), { companies: [] });
      client.setQueryData(key("company", "second"), { companies: [] });
    });
    await chooseCompany(user, "Canal Books");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();

    await user.click(screen.getByRole("link", { name: "Open second person" }));

    expect(screen.getByRole("heading", { name: "Second person" })).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Company" })).toHaveTextContent("No company")
    );
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("keeps a pending company selection visible after searching for another company", async () => {
    const user = userEvent.setup();
    api.get.mockResolvedValue(person("first", "First person"));
    api.list.mockImplementation(async ({ q }) => ({
      items: q
        ? [{ id: "other", displayName: "Other Company" }]
        : [{ id: "company", displayName: "Canal Books" }],
    }));
    renderDirectory("/crm/contacts/first");
    const select = await screen.findByRole("combobox", { name: "Company" });
    await chooseCompany(user, "Canal Books");

    await user.type(screen.getByRole("textbox", { name: "Search companies" }), "Other");
    act(() => select.focus());
    await user.keyboard("{ArrowDown}");
    await screen.findByRole("option", { name: "Other Company" });
    await user.keyboard("{Escape}");

    expect(select).toHaveTextContent("Canal Books");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("reuses the company command after a lost response and remount", async () => {
    const user = userEvent.setup();
    api.get.mockResolvedValue(person("first", "First person"));
    api.setCompany
      .mockRejectedValueOnce(new HttpError("Unavailable", 503))
      .mockResolvedValue(undefined);
    const selectCompany = async () => {
      renderDirectory("/crm/contacts/first");
      await chooseCompany(user, "Canal Books");
      await user.click(screen.getByRole("button", { name: "Save" }));
    };
    await selectCompany();
    await screen.findByRole("alert");
    cleanup();
    renderDirectory("/crm/contacts/first");
    await user.click(await screen.findByRole("button", { name: "Retry previous company change" }));
    await waitFor(() => expect(api.setCompany).toHaveBeenCalledTimes(2));
    expect(api.setCompany.mock.calls[1]).toEqual(api.setCompany.mock.calls[0]);
    expect(api.setCompany.mock.calls[0][1].expectedCompanyIds).toEqual([]);
  });

  it("uses a fresh command for a new selection and keeps the company snapshot it was based on", async () => {
    const user = userEvent.setup();
    api.get.mockResolvedValue(person("first", "First person"));
    api.company.mockResolvedValue({ companies: [{ id: "other", displayName: "Other Company" }] });
    api.setCompany.mockResolvedValue(undefined);
    sessionStorage.setItem(
      JSON.stringify(key("company-command", "first")),
      JSON.stringify({
        companyId: "company",
        idempotencyKey: "previous-command",
        expectedCompanyIds: [],
      })
    );

    const client = renderDirectory("/crm/contacts/first");
    await chooseCompany(user, "Canal Books");
    act(() => {
      client.setQueryData(key("company", "first"), {
        companies: [{ id: "updated", displayName: "Updated Company" }],
      });
    });
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.setCompany).toHaveBeenCalledOnce());
    expect(api.setCompany.mock.calls[0][1]).toMatchObject({
      companyId: "company",
      expectedCompanyIds: ["other"],
    });
    expect(api.setCompany.mock.calls[0][1].idempotencyKey).not.toBe("previous-command");
  });

  it("submits only edited fields after an identity refresh", async () => {
    const user = userEvent.setup();
    const first = person("first", "First person");
    api.get.mockResolvedValue(first);
    api.update.mockResolvedValue(first);
    const client = renderDirectory("/crm/contacts/first/edit");
    const phone = await screen.findByLabelText("Phone");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.clear(phone);

    act(() => {
      client.setQueryData(key("detail", "first"), { ...first, email: "new@example.test" });
    });

    await waitFor(() => expect(screen.getByLabelText("Email")).toHaveValue("new@example.test"));
    expect(phone).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith("first", { phone: null }));
    expect(api.update).toHaveBeenCalledTimes(1);
  });

  it("shows the missing record message on a 404", async () => {
    api.get.mockRejectedValue(new HttpError("Not Found", 404));
    renderDirectory("/crm/contacts/missing");

    expect(await screen.findByText("Record not found")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("keeps a retry action for other detail errors", async () => {
    api.get.mockRejectedValueOnce(new HttpError("Service Unavailable", 503));
    api.get.mockResolvedValue(person("first", "First person"));
    const user = userEvent.setup();
    renderDirectory("/crm/contacts/first");

    await user.click(await screen.findByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { name: "First person" })).toBeVisible();
  });
});
