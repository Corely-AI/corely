// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@corely/web-shared/shared/i18n";
import { usePortalSession, type PortalUser } from "../portal-session";
import PortalPage from "./portal-page";

const student: PortalUser = {
  userId: "user-1",
  email: "student@example.test",
  displayName: "Synthetic Student",
  role: "STUDENT",
};

const calls: string[] = [];
let refused: string[] = [];

/** Answers the portal API. Records "METHOD path" without the API base URL. */
function answer(input: RequestInfo | URL, init?: RequestInit) {
  const path = String(input).replace(/^.*?(?=\/w\/)/, "");
  calls.push(`${init?.method ?? "GET"} ${path}`);
  const route = path.replace(/^\/w\/[^/]+/, "");
  if (refused.includes(route)) {
    return Response.json({ message: "Invalid or expired code" }, { status: 400 });
  }
  const bodies: Record<string, unknown> = {
    "/portal/auth/request-code": { ok: true },
    "/portal/auth/verify-code": { accessToken: "signed-in", user: student },
    "/portal/auth/refresh": { accessToken: "refreshed" },
    "/portal/auth/logout": {},
    "/portal/me": { students: [{ id: "student-1", name: "Synthetic Student" }] },
    "/portal/students/student-1/materials": {
      items: [{ id: "doc-1", title: "Reading list", createdAt: "2027-01-02" }],
    },
    "/portal/students/student-1/invoices": { items: [] },
  };
  return Response.json(bodies[route]);
}

function Address() {
  return <output data-testid="address">{useLocation().pathname}</output>;
}

function openPortal(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Address />
      <Routes>
        <Route path="/w/:workspaceSlug/portal/*" element={<PortalPage />} />
      </Routes>
    </MemoryRouter>
  );
}

const address = () => screen.getByTestId("address").textContent;

beforeEach(() => {
  calls.length = 0;
  refused = [];
  localStorage.clear();
  usePortalSession.setState({ workspaceSlug: null, accessToken: null, user: null });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => answer(input, init))
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("student portal", () => {
  it("signs a student in with an email code for the workspace in the address", async () => {
    openPortal("/w/studio/portal");
    await waitFor(() => expect(address()).toBe("/w/studio/portal/login"));

    fireEvent.change(screen.getByPlaceholderText("name@example.com"), {
      target: { value: student.email },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send Login Code" }));
    fireEvent.change(await screen.findByPlaceholderText("000000"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify & Sign In" }));

    expect(await screen.findByText("Reading list")).toBeTruthy();
    expect(address()).toBe("/w/studio/portal");
    expect(calls.every((call) => call.includes(" /w/studio/portal/"))).toBe(true);
    expect(localStorage.getItem("portal-auth")).not.toContain("signed-in");
  });

  it("shows why a code was refused", async () => {
    refused = ["/portal/auth/verify-code"];
    openPortal("/w/studio/portal/login");
    fireEvent.change(screen.getByPlaceholderText("name@example.com"), {
      target: { value: student.email },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send Login Code" }));
    fireEvent.change(await screen.findByPlaceholderText("000000"), { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify & Sign In" }));

    expect(await screen.findByText("Invalid or expired code")).toBeTruthy();
    expect(address()).toBe("/w/studio/portal/login");
  });

  it("shows a translated message when the API cannot be reached", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    openPortal("/w/studio/portal/login");
    fireEvent.change(screen.getByPlaceholderText("name@example.com"), {
      target: { value: student.email },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send Login Code" }));

    expect(await screen.findByText("Failed to send code")).toBeTruthy();
  });

  it("restores a session after a reload", async () => {
    usePortalSession.setState({ workspaceSlug: "studio", user: student });
    openPortal("/w/studio/portal");
    expect(await screen.findByText("Reading list")).toBeTruthy();
    expect(calls[0]).toBe("POST /w/studio/portal/auth/refresh");
    expect(calls.filter((call) => call.endsWith("/auth/refresh"))).toHaveLength(1);
  });

  it("asks for sign-in when the session can no longer be refreshed", async () => {
    refused = ["/portal/auth/refresh"];
    usePortalSession.setState({ workspaceSlug: "studio", user: student });
    openPortal("/w/studio/portal");
    await waitFor(() => expect(address()).toBe("/w/studio/portal/login"));
  });

  it("does not use a session on another workspace's portal", async () => {
    usePortalSession.setState({ workspaceSlug: "studio", user: student, accessToken: "token" });
    openPortal("/w/other/portal");
    await waitFor(() => expect(address()).toBe("/w/other/portal/login"));
    expect(calls).toEqual([]);
  });

  it("ends the session on sign-out", async () => {
    usePortalSession.setState({ workspaceSlug: "studio", user: student, accessToken: "token" });
    openPortal("/w/studio/portal");
    await screen.findByText("Reading list");
    await usePortalSession.getState().logout();
    await waitFor(() => expect(address()).toBe("/w/studio/portal/login"));
    expect(calls.at(-1)).toBe("POST /w/studio/portal/auth/logout");
  });
});
