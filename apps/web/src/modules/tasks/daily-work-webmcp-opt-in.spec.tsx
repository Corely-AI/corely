import React, { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setActiveWorkspaceId } from "@corely/web-shared/shared/workspaces/workspace-store";
import { DailyWorkWebMcpOptIn } from "./daily-work-webmcp-opt-in";
import type { BrowserModelContext } from "./daily-work-webmcp";

const { request, scope } = vi.hoisted(() => ({
  request: vi.fn(),
  scope: { workspaceId: "workspace-a", userId: "user-a" as string | null },
}));

vi.mock("@corely/web-shared/lib/api-client", () => ({ apiClient: { request } }));
vi.mock("@corely/web-shared/lib/auth-provider", () => ({
  useAuth: () => ({
    user: scope.userId ? { userId: scope.userId, activeTenantId: "tenant-a" } : null,
    isLoading: false,
  }),
}));
vi.mock("@corely/web-shared/shared/workspaces/workspace-provider", () => ({
  useWorkspace: () => ({ activeWorkspace: { id: scope.workspaceId } }),
}));
vi.mock("@corely/web-shared/shared/surface", () => ({ useSurfaceId: () => "platform" }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ i18n: { language: "en" } }) }));

const result = {
  tasks: [
    {
      id: "4122b4e9-e54a-49cd-9f5e-bb4f6476ca47",
      title: "Check opening supplies",
      status: "OPEN",
      dueAt: null,
      updatedAt: "2026-11-29T09:30:00.000Z",
      sourceUrl: "https://app.corely.one/tasks?task=4122b4e9-e54a-49cd-9f5e-bb4f6476ca47",
    },
  ],
  retrievedAt: "2026-11-29T10:00:00.000Z",
  truncated: false,
};

const registerTool = vi.fn<BrowserModelContext["registerTool"]>();
const buttonName = "Allow browser task lookup";
async function enable() {
  fireEvent.click(await screen.findByRole("button", { name: buttonName }));
  await screen.findByText("Browser task lookup is on.");
  const call = registerTool.mock.lastCall;
  if (!call) {
    throw new Error("Expected one browser tool to be registered");
  }
  return call;
}

describe("Daily Work browser task lookup", () => {
  beforeEach(() => {
    scope.userId = "user-a";
    scope.workspaceId = "workspace-a";
    setActiveWorkspaceId(scope.workspaceId);
    vi.stubEnv("VITE_BACKOFFICE_WEBMCP_ENABLED", "true");
    Object.defineProperty(document, "modelContext", {
      configurable: true,
      value: { registerTool },
    });
    // jsdom 24 has cancellation primitives but lacks the browser's AbortSignal.any().
    Object.defineProperty(AbortSignal, "any", {
      configurable: true,
      value: (signals: AbortSignal[]) => {
        const controller = new AbortController();
        for (const signal of signals) {
          if (signal.aborted) {
            controller.abort(signal.reason);
            break;
          }
          signal.addEventListener("abort", () => controller.abort(signal.reason), { once: true });
        }
        return controller.signal;
      },
    });
    registerTool.mockReset().mockResolvedValue();
    request
      .mockReset()
      .mockImplementation(async (path: string) =>
        path.endsWith("/access") ? { allowed: true } : result
      );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    Reflect.deleteProperty(document, "modelContext");
    Reflect.deleteProperty(AbortSignal, "any");
    setActiveWorkspaceId(null);
  });

  it("skips eligibility and registration with the pilot disabled or native API unavailable", () => {
    vi.stubEnv("VITE_BACKOFFICE_WEBMCP_ENABLED", "");
    const view = render(<DailyWorkWebMcpOptIn />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    vi.stubEnv("VITE_BACKOFFICE_WEBMCP_ENABLED", "true");
    Reflect.deleteProperty(document, "modelContext");
    view.rerender(<DailyWorkWebMcpOptIn />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
    expect(registerTool).not.toHaveBeenCalled();
  });

  it("offers no opt-in when server eligibility is denied", async () => {
    request.mockResolvedValue({ allowed: false });
    await act(async () => {
      render(<DailyWorkWebMcpOptIn />);
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(registerTool).not.toHaveBeenCalled();
  });

  it("registers one opted-in tool, validates filters, and uses the fixed workspace", async () => {
    render(
      <StrictMode>
        <DailyWorkWebMcpOptIn />
      </StrictMode>
    );
    const toggle = await screen.findByRole("button", { name: buttonName });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(registerTool).not.toHaveBeenCalled();
    const [tool, options] = await enable();
    expect(registerTool).toHaveBeenCalledTimes(1);
    expect(tool.name).toBe("daily_work_list_tasks");
    expect(tool.annotations).toEqual({ readOnlyHint: true, untrustedContentHint: true });
    await expect(tool.execute({ workspaceId: "workspace-b" })).rejects.toThrow(
      "Invalid Daily Work filters."
    );
    await expect(tool.execute({})).resolves.toEqual(result);
    expect(request.mock.lastCall).toEqual([
      "/tasks/tool-lookup",
      {
        method: "POST",
        headers: { "X-Workspace-Id": "workspace-a", "Content-Type": "application/json" },
        body: JSON.stringify({ status: "OPEN" }),
      },
      { workspaceScope: "none", signal: expect.any(AbortSignal) },
    ]);
    fireEvent.click(toggle);
    expect(options.signal.aborted).toBe(true);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(tool.execute({})).rejects.toMatchObject({ name: "AbortError" });
  });

  it("cancels a pending registration on route exit and registers once on a fresh visit", async () => {
    let finishRegistration = () => {};
    registerTool.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishRegistration = resolve;
        })
    );
    const view = render(<DailyWorkWebMcpOptIn />);
    fireEvent.click(await screen.findByRole("button", { name: buttonName }));
    await waitFor(() => expect(registerTool).toHaveBeenCalledTimes(1));
    const call = registerTool.mock.lastCall;
    if (!call) {
      throw new Error("Expected a pending browser registration");
    }
    const [staleTool, stale] = call;
    view.unmount();
    expect(stale.signal.aborted).toBe(true);

    render(<DailyWorkWebMcpOptIn />);
    const [, current] = await enable();
    await act(async () => finishRegistration());
    expect(current.signal.aborted).toBe(false);
    expect(registerTool).toHaveBeenCalledTimes(2);
    await expect(staleTool.execute({})).rejects.toMatchObject({ name: "AbortError" });
  });

  it("discards a delayed response on workspace switch and clears consent on logout", async () => {
    const view = render(<DailyWorkWebMcpOptIn />);
    const [tool, options] = await enable();
    let respond = (_result: typeof result) => {};
    request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          respond = resolve;
        })
    );
    const rejected = expect(tool.execute({})).rejects.toMatchObject({ name: "AbortError" });
    const callSignal = request.mock.lastCall?.[2].signal as AbortSignal;
    act(() => setActiveWorkspaceId("workspace-b"));
    expect(options.signal.aborted).toBe(true);
    expect(callSignal.aborted).toBe(true);
    scope.workspaceId = "workspace-b";
    view.rerender(<DailyWorkWebMcpOptIn />);
    await act(async () => {
      respond(result);
      await rejected;
    });
    expect(await screen.findByRole("button", { name: buttonName })).toHaveAttribute(
      "aria-pressed",
      "false"
    );
    expect(registerTool).toHaveBeenCalledTimes(1);
    const [, next] = await enable();
    scope.userId = null;
    view.rerender(<DailyWorkWebMcpOptIn />);
    expect(next.signal.aborted).toBe(true);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("unregisters after changed permissions and discards service error details", async () => {
    render(<DailyWorkWebMcpOptIn />);
    const [tool, options] = await enable();
    request.mockRejectedValueOnce({ status: 403, message: "Internal reason" });
    await act(async () => {
      await expect(tool.execute({})).rejects.toThrow("Daily Work lookup is unavailable.");
    });
    expect(options.signal.aborted).toBe(true);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
