import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { DealDtoSchema, DealTableStateSchema, type DealSavedView } from "@corely/contracts";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { useDealTableState } from "../hooks/use-deal-table-state";
import { dealQueryKeys } from "../hooks/useDeal";
import { DealEditableCell } from "./deal-editable-cell";
import { DealTableToolbar } from "./deal-table-toolbar";
import { DealsTable } from "./deals-table";

const { save, edit } = vi.hoisted(() => ({ save: vi.fn(), edit: vi.fn() }));
vi.mock("@corely/web-shared/lib/crm-api", () => ({
  crmApi: { editDealCell: edit },
}));
vi.mock("@corely/web-shared/lib/crm-deal-views-api", () => ({
  crmDealViewsApi: { list: async () => [], save },
}));
vi.mock("@corely/web-shared/shared/workspaces/workspace-provider", () => ({
  useWorkspace: () => ({ activeWorkspaceId: "test" }),
}));
vi.mock("@corely/web-shared/shared/lib/permissions", () => ({
  useEffectivePermissions: () => ({}),
  hasPermission: () => false,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

function ToolbarFixture() {
  const { state, update, savedViewId } = useDealTableState("partners");
  return (
    <>
      <output aria-label="pipeline">{state.pipelineId}</output>
      <output aria-label="active view">{savedViewId}</output>
      <DealTableToolbar state={state} onChange={update} selectedId={savedViewId} stages={[]} />
    </>
  );
}

describe("CRM deal table", () => {
  it.each([false, true])("keeps later filter changes during a save: %s", async (changeFilter) => {
    let completeSave!: (view: DealSavedView) => void;
    save.mockImplementationOnce(
      () =>
        new Promise<DealSavedView>((resolve) => {
          completeSave = resolve;
        })
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/crm/deals?sort=unsupported"]}>
          <ToolbarFixture />
        </MemoryRouter>
      </QueryClientProvider>
    );
    expect(screen.getByLabelText("pipeline")).toHaveTextContent("partners");
    fireEvent.change(screen.getByLabelText("crm.table.viewName"), { target: { value: "Saved" } });
    fireEvent.click(screen.getByRole("button", { name: "crm.table.saveNew" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "crm.table.saveNew" })).toBeDisabled()
    );

    const search = screen.getByLabelText("common.search");
    if (changeFilter) {
      fireEvent.change(search, { target: { value: "new filter" } });
    }
    await act(async () => {
      completeSave({
        id: "01c72e7d-c968-411d-9780-7c2e420f96e4",
        ownerUserId: "user",
        name: "Saved",
        visibility: "PERSONAL",
        version: 1,
        updatedAt: "2026-02-01T00:00:00.000Z",
        state: DealTableStateSchema.parse({ pipelineId: "partners" }),
      });
    });
    if (changeFilter) {
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "crm.table.saveNew" })).toBeEnabled()
      );
      expect(search).toHaveValue("new filter");
      expect(screen.getByLabelText("active view")).toBeEmptyDOMElement();
    } else {
      await waitFor(() =>
        expect(screen.getByLabelText("active view")).toHaveTextContent("PERSONAL:")
      );
    }
  });

  it("opens the next edit with the committed version while refresh is in flight", async () => {
    const initial = DealDtoSchema.parse({
      id: "deal",
      title: "Initial",
      version: 1,
      tenantId: "tenant",
      partyId: "party",
      stageId: "lead",
      currency: "EUR",
      amountCents: null,
      expectedCloseDate: null,
      probability: null,
      status: "OPEN",
      ownerUserId: null,
      notes: null,
      tags: [],
      wonAt: null,
      lostAt: null,
      lostReason: null,
      createdAt: "2026-02-01T00:00:00.000Z",
      updatedAt: "2026-02-01T00:00:00.000Z",
    });
    const client = new QueryClient();
    const detailKey = dealQueryKeys.detail(initial.id);
    const refresh = vi.fn(() => new Promise<typeof initial>(() => {}));
    client.setQueryData(detailKey, initial);
    function EditorFixture() {
      const { data } = useQuery({ queryKey: detailKey, queryFn: refresh, staleTime: Infinity });
      return (
        data && (
          <DealEditableCell deal={data} field="title" enabled>
            {data.title}
          </DealEditableCell>
        )
      );
    }
    edit.mockResolvedValueOnce({ ...initial, title: "Saved", version: 2 });
    edit.mockImplementationOnce(() => new Promise(() => {}));
    render(
      <QueryClientProvider client={client}>
        <EditorFixture />
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "crm.table.editField" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Saved" } });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "crm.table.editField" })).toBeEnabled()
    );
    expect(refresh).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "crm.table.editField" }));
    expect(screen.getByRole("textbox")).toHaveValue("Saved");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Next" } });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() =>
      expect(edit).toHaveBeenLastCalledWith(
        initial.id,
        expect.objectContaining({ expectedVersion: 2 })
      )
    );
  });

  it("keeps configured headings and places loading rows inside the table", () => {
    render(
      <DealsTable
        deals={[]}
        isLoading
        columns={["title", "expectedCloseDate"]}
        stages={[]}
        canManage={false}
        onPage={vi.fn()}
      />
    );
    expect(screen.getByRole("columnheader", { name: "crm.table.fields.title" })).toBeVisible();
    expect(
      screen.getByRole("columnheader", { name: "crm.table.fields.expectedCloseDate" })
    ).toBeVisible();
    expect(screen.queryByRole("columnheader", { name: "crm.table.fields.amountCents" })).toBeNull();
    expect(screen.getByRole("status").closest("tbody")).toBe(
      screen.getByTestId("crm-deals-list-skeleton")
    );
  });
});
