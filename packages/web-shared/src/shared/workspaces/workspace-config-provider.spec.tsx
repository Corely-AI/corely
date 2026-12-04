import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { WorkspaceConfigProvider } from "./workspace-config-provider";
import { RequireCapability } from "./RequireCapability";
const state = vi.hoisted(() => ({
  workspace: {
    activeWorkspaceId: null as string | null,
    workspaces: [] as { id: string }[],
    isLoading: true,
  },
  load: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
}));
vi.mock("./workspace-provider", () => ({ useWorkspace: () => state.workspace }));
vi.mock("./workspaces-api", () => ({
  workspacesApi: { getWorkspaceConfig: (...args: unknown[]) => state.load(...args) },
}));
vi.mock("@corely/web-shared/lib/auth-provider", () => ({
  useAuth: () => ({ isAuthenticated: true }),
}));
vi.mock("../surface", () => ({ useSurfaceId: () => "platform" }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const config = {
  surfaceId: "platform",
  capabilities: { "crm.advanced": true },
  navigation: { groups: [] },
};
function content(client: QueryClient) {
  return (
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <WorkspaceConfigProvider>
          <RequireCapability capability="crm.advanced">
            <p>Authorized CRM content</p>
          </RequireCapability>
        </WorkspaceConfigProvider>
      </QueryClientProvider>
    </MemoryRouter>
  );
}
describe("Workspace capability loading and recovery", () => {
  beforeEach(() => {
    state.workspace = { activeWorkspaceId: null, workspaces: [], isLoading: true };
    state.load.mockReset().mockResolvedValue(config);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });
  it("keeps the skeleton through discovery and adoption until the first config succeeds", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let resolve!: (value: unknown) => void;
    state.load.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        })
    );
    const view = render(content(client));
    expect(screen.getByRole("status")).toHaveTextContent("common.loading");
    expect(screen.queryByRole("heading", { name: "404" })).toBeNull();
    state.workspace = {
      activeWorkspaceId: null,
      workspaces: [{ id: "workspace-a" }],
      isLoading: false,
    };
    view.rerender(content(client));
    expect(screen.getByRole("status")).toHaveTextContent("common.loading");
    expect(state.load).not.toHaveBeenCalled();
    state.workspace.activeWorkspaceId = "workspace-a";
    view.rerender(content(client));
    await waitFor(() => expect(state.load).toHaveBeenCalledOnce());
    expect(screen.queryByRole("heading", { name: "404" })).toBeNull();
    await act(async () => {
      resolve(config);
    });
    expect(await screen.findByText("Authorized CRM content")).toBeVisible();
    expect(screen.queryByRole("status")).toBeNull();
    client.clear();
  });
  it("shows a localized retry state for config failure and recovers without a false 404", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    state.workspace = {
      activeWorkspaceId: "workspace-a",
      workspaces: [{ id: "workspace-a" }],
      isLoading: false,
    };
    state.load.mockRejectedValueOnce(new Error("Synthetic configuration failure"));
    render(content(client));
    expect(await screen.findByRole("alert")).toHaveTextContent("common.error");
    expect(screen.queryByRole("heading", { name: "404" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "common.retry" }));
    expect(await screen.findByText("Authorized CRM content")).toBeVisible();
    expect(state.load).toHaveBeenCalledTimes(2);
    client.clear();
  });
  it("uses the not-found state only after authoritative config excludes the capability", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    state.workspace = {
      activeWorkspaceId: "workspace-a",
      workspaces: [{ id: "workspace-a" }],
      isLoading: false,
    };
    state.load.mockResolvedValue({ ...config, capabilities: {} });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(content(client));
    expect(await screen.findByRole("heading", { name: "404" })).toBeVisible();
    expect(screen.queryByText("Authorized CRM content")).toBeNull();
    client.clear();
  });
});
