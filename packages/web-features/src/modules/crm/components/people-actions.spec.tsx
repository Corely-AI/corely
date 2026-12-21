import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { it, expect, vi } from "vitest";
import { bulkLeadTitle } from "../lib/bulk-lead-title";
import { CrmIdentityList } from "./crm-identity-list";
const calls = vi.hoisted(() => ({ lead: vi.fn(), add: vi.fn(), create: vi.fn() }));
vi.mock("@corely/web-shared/lib/crm-api", () => ({ crmApi: { createLead: calls.lead } }));
vi.mock("@corely/web-shared/lib/crm-audience-api", () => ({
  crmAudienceApi: {
    assignmentOptions: async (cursor?: string) =>
      cursor === "A199"
        ? { items: [{ id: "existing", name: "Team", tag: "team" }], nextCursor: null }
        : { items: [], nextCursor: "A199" },
    createSegment: calls.create,
    addPerson: calls.add,
  },
}));
vi.mock("@corely/web-shared/lib/crm-identities-api", () => ({
  crmIdentitiesApi: {
    list: async ({ q }: { q?: string }) => ({
      items: ["Mira", "Ari", "Archived"]
        .filter((name) => !q || name.includes(q))
        .map((name) => ({
          id: name,
          displayName: name,
          archivedAt: name === "Archived" ? "2026" : null,
        })),
    }),
  },
}));
vi.mock("../hooks/use-crm-audience", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCrmAudience: () => ({ key: (...args: unknown[]) => args, canCreateSegment: true }),
}));
vi.mock("../hooks/use-crm-identities", () => ({
  useCrmIdentityContext: () => ({ key: (...args: unknown[]) => args, canManage: true }),
}));
vi.mock("./crm-contact-filter-bar", () => ({ CrmContactFilterBar: () => null }));
vi.mock("./crm-save-segment-dialog", () => ({ CrmSaveSegmentDialog: () => null }));
vi.mock("./crm-export-dialog", () => ({ CrmExportDialog: () => null }));
vi.mock("./crm-fields-dialog", () => ({ CrmFieldsDialog: () => null }));
vi.mock("@corely/web-shared/shared/crud", () => ({
  CrudRowActions: () => null,
  CrudListPageLayout: ({
    toolbar,
    children,
  }: {
    toolbar: React.ReactNode;
    children: React.ReactNode;
  }) => (
    <>
      {toolbar}
      {children}
    </>
  ),
}));
it("retains selected people across searches and tagging, retrying only failed leads with the same key", async () => {
  calls.create.mockResolvedValue({ id: "segment" });
  calls.lead
    .mockResolvedValueOnce({})
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({});
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <CrmIdentityList kind="INDIVIDUAL" />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const button = (name: string) => screen.getByRole("button", { name });
  const confirm = (name: string) =>
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name }));
  fireEvent.click(await screen.findByLabelText("Select Mira"));
  expect(screen.getByLabelText("Select Archived")).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Search by name"), { target: { value: "Ari" } });
  await waitFor(() => expect(screen.queryByLabelText("Select Mira")).toBeNull());
  await screen.findByLabelText("Select Ari");
  fireEvent.click(screen.getByLabelText("Select all loaded people"));
  fireEvent.click(button("Add to segment"));
  fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Load more" })).toBeNull());
  fireEvent.change(screen.getByLabelText("Segment name and tag"), { target: { value: "Coach" } });
  await waitFor(() =>
    expect(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Add to segment" })
    ).toBeEnabled()
  );
  confirm("Add to segment");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(calls.create).toHaveBeenCalledWith(
    expect.objectContaining({ filter: expect.objectContaining({ tags: ["Coach"] }) })
  );
  expect(calls.add.mock.calls.map(([, row]) => row.personId)).toEqual(["Mira", "Ari"]);
  fireEvent.click(button("Create leads"));
  fireEvent.change(screen.getByLabelText("Lead title prefix"), { target: { value: "Coaching" } });
  confirm("Create leads");
  await screen.findByRole("alert");
  confirm("Try again");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(calls.lead.mock.calls.map(([row]) => row.personId)).toEqual(["Mira", "Ari", "Ari"]);
  expect(calls.lead.mock.calls[1]).toEqual(calls.lead.mock.calls[2]);
  expect(calls.lead.mock.calls[1][0]).toMatchObject({ title: "Coaching – Ari", status: "NEW" });
});

it("reserves title space for the name and marks oversized names", () => {
  const prefix = "X".repeat(120);
  const name = "A".repeat(80) + " Smith";
  expect(bulkLeadTitle(prefix, name)).toBe("X".repeat(197 - name.length) + " – " + name);
  expect(bulkLeadTitle("Coach", "Sam")).toBe("Coach – Sam");
  expect(bulkLeadTitle(prefix, "A".repeat(200))).toBe("A".repeat(200));
  expect(bulkLeadTitle(prefix, "A".repeat(200) + " Smith")).toBe("…" + "A".repeat(193) + " Smith");
  expect(bulkLeadTitle("X😀", "A".repeat(195))).toBe("X – " + "A".repeat(195));
});
