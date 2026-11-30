import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FinanceMcpToolNames } from "@corely/contracts";
import { setActiveWorkspaceId } from "@corely/web-shared/shared/workspaces/workspace-store";
import type * as ReactI18next from "react-i18next";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { BrowserModelContext } from "../mcp-browser/browser-model-context";
import { FinanceBrowserToolOptIn } from "./finance-browser-tool-opt-in";
import { FinanceMcpReviewPage } from "./finance-mcp-review-page";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("@corely/web-shared/lib/api-client", () => ({ apiClient: { request } }));
vi.mock("@corely/web-shared/lib/auth-provider", () => ({
  useAuth: () => ({ user: { userId: "user-a", activeTenantId: "tenant-a" }, isLoading: false }),
}));
vi.mock("@corely/web-shared/shared/workspaces/workspace-provider", () => ({
  useWorkspace: () => ({ activeWorkspace: { id: "workspace-a" } }),
}));
vi.mock("@corely/web-shared/shared/surface", () => ({ useSurfaceId: () => "platform" }));
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof ReactI18next>()),
  useTranslation: () => ({ i18n: { language: "en" } }),
}));

const proposalId = "e4a7961e-134d-4a78-be4f-2fd5a55f0ca9";
const path = "/mcp-finance/approvals/" + proposalId;
const view = {
  id: proposalId,
  operation: "invoice.updateDraft",
  state: "pending",
  expiresAt: "2035-01-02T12:00:00Z",
  preview: {
    before: { customerName: "River Studio", currency: "EUR", dueDate: "2026-12-03" },
    after: {
      customerName: "Linden Studio",
      currency: "EUR",
      dueDate: "2026-12-10",
      lineItems: [{ description: "Studio cleaning", qty: 1.5, unitPriceCents: 2000 }],
    },
  },
};
const result = {
  id: "invoice-draft",
  sourceUrl: "https://app.corely.one/invoices/invoice-draft?workspaceId=workspace-a",
};

function renderReview() {
  render(
    <MemoryRouter initialEntries={["/settings/mcp-draft-approvals/" + proposalId]}>
      <Routes>
        <Route path="/settings/mcp-draft-approvals/:id" element={<FinanceMcpReviewPage />} />
      </Routes>
    </MemoryRouter>
  );
}

const names = FinanceMcpToolNames.invoices;
const input = z.object({}).strict();
const output = z.object({ value: z.string() }).strict();
const tools = {
  [names.lookup]: { input, output },
  [names.createDraft]: { input, output },
};
function discovery(...names: string[]) {
  return {
    tools: names,
    descriptors: names.map((name) => ({
      name,
      description: "Look up a sample",
      inputSchema: { type: "object" },
      readOnly: name === FinanceMcpToolNames.invoices.lookup,
    })),
  };
}

beforeEach(() => {
  request.mockReset();
  setActiveWorkspaceId("workspace-a");
  vi.stubEnv("VITE_BACKOFFICE_WEBMCP_ENABLED", "true");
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
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(AbortSignal, "any");
  Reflect.deleteProperty(document, "modelContext");
  vi.unstubAllEnvs();
  setActiveWorkspaceId(null);
});

describe("Finance MCP draft review", () => {
  it("shows the current and proposed fields and recovers a confirmed draft after a lost response", async () => {
    request
      .mockResolvedValueOnce(view)
      .mockRejectedValueOnce(new Error("Connection interrupted"))
      .mockResolvedValueOnce({ ...view, state: "confirmed", result });
    renderReview();
    expect(await screen.findByRole("heading", { name: "Current draft" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Proposed draft" })).toBeVisible();
    expect(screen.getByText("Linden Studio")).toBeVisible();
    expect(screen.getByText("Studio cleaning")).toBeVisible();
    expect(request).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Confirm and save draft" }));
    expect(await screen.findByRole("heading", { name: "Draft saved" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Open saved draft" })).toHaveAttribute(
      "href",
      "/invoices/invoice-draft?workspaceId=workspace-a"
    );
    expect(request.mock.calls.map(([path, options]) => [path, options.method])).toEqual([
      [path, "GET"],
      [path + "/confirm", "POST"],
      [path, "GET"],
    ]);
    expect(request.mock.calls[1][1]).toMatchObject({
      headers: { "X-Workspace-Id": "workspace-a" },
    });
  });

  it("removes preview data after current access is denied on confirmation", async () => {
    request
      .mockResolvedValueOnce(view)
      .mockRejectedValueOnce({ status: 403, message: "private details" });
    renderReview();
    fireEvent.click(await screen.findByRole("button", { name: "Confirm and save draft" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This proposal is unavailable.");
    expect(screen.queryByText("Linden Studio")).not.toBeInTheDocument();
    expect(screen.queryByText("private details")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Confirm and save draft" })
    ).not.toBeInTheDocument();
  });

  it("shows the exact amount even when the currency normally displays no decimal places", async () => {
    request.mockResolvedValueOnce({
      ...view,
      operation: "expense.createDraft",
      preview: { currency: "JPY", totalAmountCents: 1234 },
    });
    renderReview();
    expect(await screen.findByText(/12\.34/)).toBeVisible();
  });

  it("cancels the proposal without requesting confirmation", async () => {
    request.mockResolvedValueOnce(view).mockResolvedValueOnce({ ...view, state: "cancelled" });
    renderReview();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel proposal" }));
    expect(await screen.findByRole("heading", { name: "Proposal cancelled" })).toBeVisible();
    expect(request.mock.lastCall?.[0]).toBe(path + "/cancel");
    expect(screen.queryByRole("link", { name: "Open saved draft" })).not.toBeInTheDocument();
  });
});

describe("Finance WebMCP opt-in", () => {
  it("scopes discovery to consent and discards delayed output after a workspace switch", async () => {
    const registerTool = vi.fn<BrowserModelContext["registerTool"]>().mockResolvedValue();
    Object.defineProperty(document, "modelContext", {
      configurable: true,
      value: { registerTool },
    });
    let release = (_value: { value: string }) => {};
    request
      .mockResolvedValueOnce(discovery(names.lookup, "other_domain_write"))
      .mockResolvedValueOnce(discovery(names.lookup, names.createDraft, "other_domain_write"))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = resolve;
          })
      )
      .mockResolvedValue(discovery());
    render(<FinanceBrowserToolOptIn domain="invoices" tools={tools} />);
    const toggle = await screen.findByRole("button", { name: "Allow browser invoice tools" });
    expect(screen.queryByText(/Agents can propose/)).not.toBeInTheDocument();
    fireEvent.click(toggle);
    await screen.findByText("Browser tools are on for this visit.");
    expect(registerTool).toHaveBeenCalledTimes(1);
    const call = registerTool.mock.lastCall;
    if (!call) {
      throw new Error("Expected tool registration after opt-in");
    }
    const [tool, options] = call;
    expect(tool).toMatchObject({ name: names.lookup, annotations: { readOnlyHint: true } });
    const rejected = expect(tool.execute({})).rejects.toMatchObject({ name: "AbortError" });
    await waitFor(() =>
      expect(request.mock.lastCall?.[0]).toBe("/mcp-finance/tools/" + names.lookup)
    );
    act(() => setActiveWorkspaceId("workspace-b"));
    expect(options.signal.aborted).toBe(true);
    await act(async () => {
      release({ value: "previous workspace data" });
      await rejected;
    });
  });
});
