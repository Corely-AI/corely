// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@corely/web-shared/shared/i18n";
import type { PortalVerifiedSession } from "@corely/contracts";
import { PORTAL_SESSION_STORAGE_KEY, usePortalSession } from "../portal-session";
import PortalPage from "./portal-page";

const student: PortalVerifiedSession["user"] = {
  userId: "user-1",
  email: "student@example.test",
  displayName: "Synthetic Student",
  role: "STUDENT",
};
const session = { workspaceSlug: "studio", sessionId: "session-1", user: student };
const replacement = {
  workspaceSlug: "other",
  sessionId: "session-2",
  user: { ...student, userId: "user-2" },
};

const calls: string[] = [];
const requestBodies = new Map<string, unknown>();
let refused: string[] = [];
let refreshedSessionId = session.sessionId;

/** Answers the portal API. Records "METHOD path" without the API base URL. */
function answer(input: RequestInfo | URL, init?: RequestInit) {
  const path = String(input).replace(/^.*?(?=\/w\/)/, "");
  calls.push(`${init?.method ?? "GET"} ${path}`);
  const route = path.replace(/^\/w\/[^/]+/, "");
  if (typeof init?.body === "string") {
    requestBodies.set(route, JSON.parse(init.body));
  }
  if (refused.includes(route)) {
    return Response.json({ message: "Invalid or expired code" }, { status: 400 });
  }
  const bodies: Record<string, unknown> = {
    "/portal/auth/request-code": { ok: true },
    "/portal/auth/verify-code": {
      sessionId: session.sessionId,
      accessToken: "signed-in",
      user: student,
    },
    "/portal/auth/refresh": { sessionId: refreshedSessionId, accessToken: "refreshed" },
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
  requestBodies.clear();
  refused = [];
  refreshedSessionId = session.sessionId;
  localStorage.clear();
  usePortalSession.setState({ session: null, accessToken: null });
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
    usePortalSession.setState({ session });
    openPortal("/w/studio/portal");
    expect(await screen.findByText("Reading list")).toBeTruthy();
    expect(calls[0]).toBe("POST /w/studio/portal/auth/refresh");
    expect(requestBodies.get("/portal/auth/refresh")).toEqual({
      sessionId: session.sessionId,
      userId: student.userId,
    });
    expect(calls.filter((call) => call.endsWith("/auth/refresh"))).toHaveLength(1);
  });

  it("asks for sign-in when the session can no longer be refreshed", async () => {
    refused = ["/portal/auth/refresh"];
    usePortalSession.setState({ session });
    openPortal("/w/studio/portal");
    await waitFor(() => expect(address()).toBe("/w/studio/portal/login"));
  });

  it("discards a refresh response for another login without loading any student records", async () => {
    refreshedSessionId = replacement.sessionId;
    usePortalSession.setState({ session });
    openPortal("/w/studio/portal");
    await waitFor(() => expect(address()).toBe("/w/studio/portal/login"));
    expect(calls).toEqual(["POST /w/studio/portal/auth/refresh"]);
  });

  it("does not use a session on another workspace's portal", async () => {
    usePortalSession.setState({ session, accessToken: "token" });
    openPortal("/w/other/portal");
    await waitFor(() => expect(address()).toBe("/w/other/portal/login"));
    expect(calls).toEqual([]);
  });

  it("ends the session on sign-out", async () => {
    usePortalSession.setState({ session, accessToken: "token" });
    openPortal("/w/studio/portal");
    await screen.findByText("Reading list");
    await act(() => usePortalSession.getState().logout());
    await waitFor(() => expect(address()).toBe("/w/studio/portal/login"));
    expect(calls.at(-1)).toBe("POST /w/studio/portal/auth/logout");
  });

  it("clears the stale tab when a different login replaces its stored session", async () => {
    usePortalSession.setState({ session, accessToken: "token" });
    openPortal("/w/studio/portal");
    await screen.findByText("Reading list");
    localStorage.setItem(PORTAL_SESSION_STORAGE_KEY, JSON.stringify(replacement));
    fireEvent(window, new StorageEvent("storage", { key: PORTAL_SESSION_STORAGE_KEY }));
    await waitFor(() => expect(address()).toBe("/w/studio/portal/login"));
    expect(localStorage.getItem(PORTAL_SESSION_STORAGE_KEY)).toBe(JSON.stringify(replacement));
    expect(calls).not.toContain("POST /w/studio/portal/auth/logout");
  });

  it("signs out only the old login if sign-out happens before the storage event arrives", async () => {
    usePortalSession.setState({ session, accessToken: "token" });
    localStorage.setItem(PORTAL_SESSION_STORAGE_KEY, JSON.stringify(replacement));
    await usePortalSession.getState().logout();
    expect(requestBodies.get("/portal/auth/logout")).toEqual({
      sessionId: session.sessionId,
      userId: student.userId,
    });
    expect(localStorage.getItem(PORTAL_SESSION_STORAGE_KEY)).toBe(JSON.stringify(replacement));
  });

  it("ignores an older refresh that finishes after a new sign-in", async () => {
    let respond!: (response: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
        String(input).endsWith("/auth/refresh")
          ? new Promise<Response>((resolve) => {
              respond = resolve;
            })
          : Promise.resolve(answer(input, init))
      )
    );
    usePortalSession.setState({ session });
    const refreshing = usePortalSession.getState().refreshSession();
    usePortalSession.getState().login(replacement.workspaceSlug, {
      ...replacement,
      accessToken: "new-login",
    });
    respond(Response.json({ sessionId: session.sessionId, accessToken: "old-refresh" }));
    await refreshing;
    expect(usePortalSession.getState()).toMatchObject({
      session: replacement,
      accessToken: "new-login",
    });
  });
});
