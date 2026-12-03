import React from "react";
import { HttpError } from "@corely/api-client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useBookingWorkspace } from "./use-booking-workspace";

const request = vi.hoisted(() => vi.fn());
vi.mock("@corely/web-shared/lib/api-client", () => ({ apiClient: { request } }));
vi.mock("@corely/web-shared/lib/auth-provider", () => ({
  useAuth: () => ({ user: { userId: "admin", activeTenantId: "tenant-a" } }),
}));
vi.mock("@corely/web-shared/shared/workspaces/workspace-provider", () => ({
  useWorkspace: () => ({
    activeWorkspace: { id: "studio-a", publicEnabled: true, publicModules: { booking: true } },
  }),
}));

const configuration = {
  workspaceId: "studio-a",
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
      {
        id: "daily-work",
        label: "Daily Work",
        availability: { status: "available", route: "/app/tasks" },
      },
    ],
  },
};

function loadBooking() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderHook(() => useBookingWorkspace(), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

afterEach(() => {
  cleanup();
  request.mockReset();
});

it("keeps the standard Booking launch available when Studio denies the workspace admin", async () => {
  request
    .mockResolvedValueOnce(configuration)
    .mockRejectedValueOnce(new HttpError("Workspace access denied", 403));

  const { result } = loadBooking();

  await waitFor(() => expect(result.current.status).toBe("success"));
  expect(result.current.data).toMatchObject({
    hasPublishedStudio: false,
    canSetUpStudio: false,
    links: [{ id: "daily-work" }],
  });
  expect(request).toHaveBeenLastCalledWith(
    "/openbuk/studio",
    { headers: { "X-Workspace-Id": "studio-a" } },
    { workspaceScope: "none", signal: expect.any(AbortSignal) }
  );
});

it("surfaces an unexpected Studio failure so the launcher can offer a retry", async () => {
  const failure = new HttpError("Service unavailable", 503);
  request.mockResolvedValueOnce(configuration).mockRejectedValueOnce(failure);

  const { result } = loadBooking();

  await waitFor(() => expect(result.current.status).toBe("error"));
  expect(result.current.error).toBe(failure);
});

it("uses the Studio schedule when the Studio API confirms management access", async () => {
  request
    .mockResolvedValueOnce(configuration)
    .mockResolvedValueOnce({ studio: { slug: "studio-a" }, canManage: true });

  const { result } = loadBooking();

  await waitFor(() => expect(result.current.status).toBe("success"));
  expect(result.current.data).toMatchObject({ hasPublishedStudio: true, canSetUpStudio: true });
});

it("keeps a workspace configuration denial distinct from a Studio denial", async () => {
  const failure = new HttpError("Workspace access denied", 403);
  request.mockRejectedValueOnce(failure);

  const { result } = loadBooking();

  await waitFor(() => expect(result.current.status).toBe("error"));
  expect(result.current.error).toBe(failure);
  expect(request).toHaveBeenCalledOnce();
});
