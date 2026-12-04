import React from "react";
import { HttpError } from "@corely/api-client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { BookingEntry } from "./booking-entry";
import { useBookingWorkspace } from "./use-booking-workspace";

const { request, workspace } = vi.hoisted(() => ({
  request: vi.fn(),
  workspace: { id: "studio-a", publicEnabled: true, publicModules: { booking: true } },
}));
let selection: { activeWorkspaceId: string | null; activeWorkspace: typeof workspace | null };
vi.mock("@corely/web-shared/lib/api-client", () => ({ apiClient: { request } }));
vi.mock("@corely/web-shared/lib/auth-provider", () => ({
  useAuth: () => ({ user: { userId: "admin", activeTenantId: "tenant-a" } }),
}));
vi.mock("@corely/web-shared/shared/workspaces/workspace-provider", () => ({
  useWorkspace: () => selection,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { language: "en" }, t: (key: string) => key }),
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
  workspace.publicEnabled = true;
});

beforeEach(() => {
  selection = { activeWorkspaceId: workspace.id, activeWorkspace: workspace };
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

function AppointmentDestination() {
  const { pathname, search, hash } = useLocation();
  return <output>{pathname + search + hash}</output>;
}

function openBooking(initialEntry = "/booking?workspaceId=studio-a#summary") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const entry = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter
        initialEntries={[initialEntry]}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <Routes>
          <Route path="/booking" element={<BookingEntry />} />
          <Route path="/booking/bookings" element={<AppointmentDestination />} />
          <Route path="/openbuk/app" element={<AppointmentDestination />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const { rerender } = render(entry());
  return () => rerender(entry());
}

it("waits to choose a destination until the provider adopts a fallback workspace", async () => {
  selection = { activeWorkspaceId: "stale-workspace", activeWorkspace: null };
  request.mockResolvedValueOnce(configuration).mockResolvedValueOnce({
    studio: { slug: "studio-a" },
    canManage: true,
  });

  const refreshEntry = openBooking("/booking?view=week#summary");

  expect(screen.queryByText("/booking/bookings?view=week#summary")).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("common.loading");
  expect(request).not.toHaveBeenCalled();

  selection = { activeWorkspaceId: workspace.id, activeWorkspace: workspace };
  refreshEntry();

  expect(await screen.findByText("/openbuk/app?view=week#summary")).toBeVisible();
});

it("opens standard Appointments without loading the optional Studio configuration", async () => {
  workspace.publicEnabled = false;
  request.mockReturnValue(new Promise(() => {}));

  openBooking();

  expect(await screen.findByText("/booking/bookings?workspaceId=studio-a#summary")).toBeVisible();
  expect(request).not.toHaveBeenCalled();
});

it.each([
  { name: "unavailable package", response: new HttpError("Service unavailable", 503) },
  { name: "invalid package", response: { workspaceId: "studio-a", operationalPackage: null } },
])("opens Appointments automatically with an $name", async ({ response }) => {
  if (response instanceof HttpError) {
    request.mockRejectedValue(response);
  } else {
    request.mockResolvedValue(response);
  }

  openBooking();

  expect(await screen.findByText("/booking/bookings?workspaceId=studio-a#summary")).toBeVisible();
});

it("continues into Schedule when Studio confirms a published workspace", async () => {
  request.mockResolvedValueOnce(configuration).mockResolvedValueOnce({
    studio: { slug: "studio-a" },
    canManage: true,
  });

  openBooking();

  expect(await screen.findByText("/openbuk/app?workspaceId=studio-a#summary")).toBeVisible();
});
