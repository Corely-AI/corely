import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import BookingPublicPageRedirect from "./BookingPublicPageRedirect";

const state = vi.hoisted(() => ({ published: true, request: vi.fn() }));
vi.mock("@corely/web-shared/lib/api-client", () => ({ apiClient: { request: state.request } }));
vi.mock("@corely/web-shared/lib/auth-provider", () => ({
  useAuth: () => ({ user: { userId: "owner", activeTenantId: "tenant-a" } }),
}));
vi.mock("@corely/web-shared/shared/workspaces/workspace-provider", () => ({
  useWorkspace: () => ({
    isLoading: false,
    activeWorkspace: {
      id: "workspace-a",
      slug: "workspace-alias",
      publicEnabled: state.published,
      publicModules: { booking: true },
    },
  }),
}));
vi.mock("@corely/web-shared/shared/i18n/ui-copy", () => ({
  useUiCopy: () => (key: string) => key,
}));

function openPage() {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <BookingPublicPageRedirect />
    </QueryClientProvider>
  );
}

describe("Backoffice booking page link", () => {
  afterEach(() => {
    cleanup();
    state.published = true;
    state.request.mockReset();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("uses the active workspace’s published studio slug on the shared host", async () => {
    vi.stubEnv("VITE_OPENBUK_BOOKING_URL", "");
    state.request.mockResolvedValue({ studio: { slug: "public-studio" } });
    const fetchStudio = vi.fn().mockResolvedValue(Response.json({ studio: {} }));
    vi.stubGlobal("fetch", fetchStudio);
    openPage();
    expect(await screen.findByRole("link", { name: "open-booking-page" })).toHaveAttribute(
      "href",
      "/openbuk/book/public-studio"
    );
    expect(state.request).toHaveBeenCalledWith(
      "/openbuk/studio",
      { headers: { "X-Workspace-Id": "workspace-a" } },
      expect.objectContaining({ workspaceScope: "none" })
    );
    expect(fetchStudio).toHaveBeenCalledWith(
      expect.stringMatching(/\/w\/public-studio\/public\/openbuk\/studio$/),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });

  it("does not redirect a configured studio whose public catalog is unavailable", async () => {
    state.request.mockResolvedValue({ studio: { slug: "public-studio" } });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
    openPage();
    expect(await screen.findByText("booking-page-unpublished")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("never links to a studio while workspace publishing is disabled", () => {
    state.published = false;
    openPage();
    expect(screen.getByText("booking-page-unpublished")).toBeInTheDocument();
    expect(state.request).not.toHaveBeenCalled();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("preserves the published legacy page when no OpenBuk studio is configured", async () => {
    vi.stubEnv("VITE_PUBLIC_WEB_BASE_URL", "https://legacy.example.test");
    state.request.mockResolvedValue({ studio: null });
    openPage();
    expect(await screen.findByRole("link", { name: "open-booking-page" })).toHaveAttribute(
      "href",
      "https://legacy.example.test/w/workspace-alias/book/workspace-alias"
    );
  });

  it("exposes a retry instead of falling back after a failed lookup", async () => {
    state.request.mockRejectedValueOnce(new Error("network unavailable")).mockResolvedValue({
      studio: null,
    });
    openPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("booking-page-load-failed");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "retry" }));
    await waitFor(() => expect(screen.getByRole("link")).toBeInTheDocument());
  });
});
