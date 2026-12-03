import React from "react";
import {
  OpenBukSetupDraftSchema,
  type OpenBukSetupDraft,
  type WorkspaceDto,
} from "@corely/contracts";
import {
  getActiveWorkspaceId,
  setActiveWorkspaceId,
} from "@corely/web-shared/shared/workspaces/workspace-store";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import EmbeddedStudio from "./embedded-studio";

const { request, toastSuccess, workspaceContext } = vi.hoisted(() => ({
  request: vi.fn(),
  toastSuccess: vi.fn(),
  workspaceContext: {
    activeWorkspace: null as WorkspaceDto | null,
    setWorkspace: vi.fn(),
  },
}));
vi.mock("@corely/web-shared/shared/workspaces/workspace-provider", () => ({
  useWorkspace: () => workspaceContext,
}));
vi.mock("@corely/web-shared/lib/auth-provider", () => ({
  useAuth: () => ({ user: { userId: "manager", activeTenantId: "tenant-a" } }),
}));
vi.mock("sonner", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  toast: { success: toastSuccess },
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ i18n: { language: "en" } }) }));
vi.mock("./shared/api", () => ({
  api: { request },
  auth: { loadStoredTokens: vi.fn(), getAccessToken: () => "synthetic-token" },
  json: (method: string, value: unknown) => ({ method, body: JSON.stringify(value) }),
}));
vi.mock("./modules/studio/operations-plan-form", () => ({ OperationsPlanForm: () => null }));
vi.mock("./modules/studio/appointment-review", () => ({
  AppointmentReviewPanel: () => null,
  appointmentReviewClient: vi.fn(),
  ReviewUnavailable: () => null,
}));

const workspace: WorkspaceDto = {
  id: "studio-a",
  name: "Synthetic Salon",
  legalEntityId: "legal-a",
  kind: "COMPANY",
  onboardingStatus: "NEW",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

function RoutingProbe() {
  return <output aria-label="Current path">{useLocation().pathname}</output>;
}

function renderStudio(
  initialWorkspace: WorkspaceDto | null,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
) {
  workspaceContext.activeWorkspace = initialWorkspace;
  setActiveWorkspaceId(initialWorkspace?.id ?? null);
  workspaceContext.setWorkspace.mockImplementation((id: string) => setActiveWorkspaceId(id));
  client.setQueryData(["workspaces", "tenant-a"], [workspace]);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter
        initialEntries={["/openbuk/app/settings"]}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <EmbeddedStudio />
        <RoutingProbe />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function prepareSave(publish: boolean) {
  let complete!: () => void;
  let savedDraft: OpenBukSetupDraft | null = null;
  const write = vi.fn(
    (body: string) =>
      new Promise<unknown>((resolve) => {
        const draft = OpenBukSetupDraftSchema.parse(JSON.parse(body));
        complete = () => {
          savedDraft = draft;
          resolve(publish ? { studio: { ...draft, slug: "salon" } } : { draft });
        };
      })
  );
  request.mockImplementation(async (path: string, options?: { method?: string; body?: string }) => {
    if (path === "/openbuk/studio") {
      return { studio: null, canManage: true };
    }
    if (path === "/openbuk/setup" && options?.method !== "PUT") {
      return { draft: savedDraft };
    }
    if (path === "/workspaces/pilot-setup/start") {
      return { workspace };
    }
    if (path === "/openbuk/setup" || path === "/openbuk/studio/publish") {
      return write(options?.body ?? "");
    }
    if (path.startsWith("/workspaces/studio-a/config?")) {
      return {
        workspaceId: workspace.id,
        currentUser: { isWorkspaceAdmin: true },
        operationalPackage: {
          packageId: "internal-operations",
          client: "openbuk-web",
          experiences: [
            {
              id: "schedule",
              label: "Schedule",
              availability: { status: "available", route: "/openbuk/app" },
            },
          ],
        },
      };
    }
    throw new Error("Unexpected request " + path);
  });
  return { write, finish: () => complete() };
}

async function submit(publish: boolean, name = workspace.name) {
  fireEvent.change(await screen.findByLabelText("Studio name"), {
    target: { value: name },
  });
  fireEvent.change(screen.getByLabelText("Time zone"), { target: { value: "Europe/Berlin" } });
  if (publish) {
    fireEvent.change(screen.getByLabelText("Service name"), { target: { value: "Consultation" } });
    fireEvent.change(screen.getByLabelText("Team member’s name"), { target: { value: "Alex" } });
  }
  const button = screen.getByRole<HTMLButtonElement>("button", {
    name: publish ? /save & publish booking page/i : "Save draft",
  });
  const form = button.form;
  if (!form) {
    throw new Error("Missing studio setup form");
  }
  fireEvent(
    form,
    new SubmitEvent("submit", { bubbles: true, cancelable: true, submitter: button })
  );
}

afterEach(() => {
  cleanup();
  setActiveWorkspaceId(null);
  workspaceContext.setWorkspace.mockReset();
  toastSuccess.mockReset();
  request.mockReset();
});

it.each([
  { publish: false, action: "draft" },
  { publish: true, action: "publication" },
])(
  "completes a $action in its original workspace without restoring its selection",
  async ({ publish }) => {
    const { write, finish } = prepareSave(publish);
    renderStudio(workspace);
    await submit(publish);
    await waitFor(() => expect(write).toHaveBeenCalledOnce());
    expect(request).toHaveBeenLastCalledWith(
      publish ? "/openbuk/studio/publish" : "/openbuk/setup",
      expect.objectContaining({
        headers: expect.objectContaining({ "X-Workspace-Id": workspace.id }),
      }),
      { workspaceScope: "none" }
    );

    act(() => setActiveWorkspaceId("workspace-b"));
    await act(async () => finish());

    expect(workspaceContext.setWorkspace).not.toHaveBeenCalled();
    expect(getActiveWorkspaceId()).toBe("workspace-b");
    expect(screen.getByLabelText("Current path")).toHaveTextContent("/openbuk/app/settings");
    expect(toastSuccess).toHaveBeenCalledWith(
      publish ? "Your booking page is ready" : expect.stringMatching(/^Draft saved/),
      { description: workspace.name }
    );
  }
);

it("adopts the studio workspace for a first draft when the user has no selection", async () => {
  const { write, finish } = prepareSave(false);
  renderStudio(null);
  await submit(false);
  await waitFor(() => expect(write).toHaveBeenCalledOnce());
  await act(async () => finish());

  expect(workspaceContext.setWorkspace).toHaveBeenCalledWith(workspace.id, workspace);
  expect(getActiveWorkspaceId()).toBe(workspace.id);
  expect(screen.getByText(/^Draft saved\./)).toBeVisible();
});

it("opens Schedule after publication when the studio workspace is still selected", async () => {
  const { write, finish } = prepareSave(true);
  renderStudio(workspace);
  await submit(true);
  await waitFor(() => expect(write).toHaveBeenCalledOnce());
  await act(async () => finish());

  expect(workspaceContext.setWorkspace).toHaveBeenCalledWith(
    workspace.id,
    expect.objectContaining({ publicEnabled: true, publicModules: { booking: true } })
  );
  expect(screen.getByLabelText("Current path")).toHaveTextContent(/^\/openbuk\/app$/);
});

it("leaves workspace selection alone when the studio closes before the write completes", async () => {
  const { write, finish } = prepareSave(false);
  const view = renderStudio(workspace);
  await submit(false);
  await waitFor(() => expect(write).toHaveBeenCalledOnce());

  view.unmount();
  await act(async () => finish());

  expect(workspaceContext.setWorkspace).not.toHaveBeenCalled();
  expect(getActiveWorkspaceId()).toBe(workspace.id);
});

it("waits for the pending draft before reading setup on return to the same workspace", async () => {
  const { write, finish } = prepareSave(false);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const firstView = renderStudio(workspace, client);
  await submit(false, "Updated studio name");
  await waitFor(() => expect(write).toHaveBeenCalledOnce());

  firstView.unmount();
  setActiveWorkspaceId("workspace-b");
  renderStudio(workspace, client);
  const countSetupReads = () =>
    request.mock.calls.filter(([path, options]) => path === "/openbuk/setup" && !options?.method)
      .length;
  try {
    await act(async () => {});
    expect(countSetupReads()).toBe(1);
    expect(screen.queryByLabelText("Studio name")).not.toBeInTheDocument();
  } finally {
    await act(async () => finish());
  }

  expect(await screen.findByLabelText("Studio name")).toHaveValue("Updated studio name");
  expect(countSetupReads()).toBe(2);
  expect(toastSuccess).toHaveBeenCalledWith(expect.stringMatching(/^Draft saved/), {
    description: workspace.name,
  });
  expect(workspaceContext.setWorkspace).not.toHaveBeenCalled();
});

it("keeps a completed write from notifying a newer session in the same tenant", async () => {
  const { write, finish } = prepareSave(true);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = renderStudio(workspace, client);
  await submit(true);
  await waitFor(() => expect(write).toHaveBeenCalledOnce());

  view.unmount();
  client.clear();
  client.setQueryData(["workspaces", "tenant-a"], [workspace]);
  setActiveWorkspaceId("workspace-b");
  await act(async () => finish());

  expect(toastSuccess).not.toHaveBeenCalled();
  expect(workspaceContext.setWorkspace).not.toHaveBeenCalled();
  expect(getActiveWorkspaceId()).toBe("workspace-b");
});
