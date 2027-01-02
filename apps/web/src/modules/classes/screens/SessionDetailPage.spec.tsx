import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SessionDetailPage from "./SessionDetailPage";

const api = vi.hoisted(() => ({
  getSession: vi.fn(),
  getSessionAttendance: vi.fn(),
  listEnrollments: vi.fn(),
  upsertAttendance: vi.fn(),
}));

vi.mock("@/lib/classes-api", () => ({ classesApi: api }));
vi.mock("@/lib/customers-api", () => ({
  customersApi: { listCustomers: vi.fn().mockResolvedValue({ customers: [] }) },
}));
vi.mock("../../portal/components/MaterialsSection", () => ({
  MaterialsSection: () => <div>Materials</div>,
}));

const lesson = `# Lesson 2

## 1 Goals

| Word | Meaning |
| --- | --- |
| Haus | house |

## 8 Answer key

1 b <script>window.lessonRan = true</script> <img src=x onerror="alert(1)">
`;

function open(session: { topic?: string; notes?: string | null }) {
  api.getSession.mockResolvedValue({
    session: {
      id: "session-1",
      classGroupId: "group-1",
      startsAt: "2027-01-11T17:00:00.000Z",
      status: "PLANNED",
      ...session,
    },
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={["/sessions/session-1"]}>
        <Link to="/sessions/session-1">First</Link>
        <Link to="/sessions/session-2">Second</Link>
        <Routes>
          <Route path="/sessions/:id" element={<SessionDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  api.getSessionAttendance.mockResolvedValue({ items: [], locked: false });
  api.listEnrollments.mockResolvedValue({
    items: [{ id: "enrollment-1", studentClientId: "student-1" }],
  });
  api.upsertAttendance.mockResolvedValue({ items: [], locked: false });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("session page", () => {
  it("shows the topic and a lesson whose sections start closed", async () => {
    open({ topic: "Daily life", notes: lesson });

    expect(await screen.findByRole("heading", { level: 1, name: "Daily life" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Back to sessions" })).toHaveAttribute(
      "href",
      "/sessions"
    );
    expect(
      screen.getByText("For staff only. Students don't see this in the portal.")
    ).toBeVisible();
    const goals = screen.getByRole("button", { name: "1 Goals" });
    const key = screen.getByRole("button", { name: "8 Answer key" });
    expect(goals).toHaveAttribute("aria-expanded", "false");
    expect(key).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Haus")).not.toBeInTheDocument();

    fireEvent.click(goals);
    expect(screen.getByRole("cell", { name: "Haus" })).toBeVisible();
    expect(key).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(goals);
    expect(screen.queryByRole("cell", { name: "Haus" })).not.toBeInTheDocument();
  });

  it("does not run or insert HTML from the notes", async () => {
    open({ topic: "Daily life", notes: lesson });
    const key = await screen.findByRole("button", { name: "8 Answer key" });
    fireEvent.click(key);

    const content = screen.getByRole("region", { name: "8 Answer key" });
    expect(content).toHaveTextContent("1 b");
    expect(content.querySelector("script, img")).toBeNull();
  });

  it("closes the sections when another session is opened", async () => {
    open({ topic: "Daily life", notes: lesson });
    await screen.findByRole("button", { name: "8 Answer key" });
    fireEvent.click(screen.getByRole("link", { name: "Second" }));
    fireEvent.click(await screen.findByRole("button", { name: "8 Answer key" }));
    expect(screen.getByRole("region", { name: "8 Answer key" })).toBeVisible();

    // The first session is still cached, so the page switches without a loading state.
    fireEvent.click(screen.getByRole("link", { name: "First" }));
    expect(screen.getByRole("button", { name: "8 Answer key" })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
  });

  it("shows short notes without sections", async () => {
    open({ notes: "Bring **the book**." });
    expect((await screen.findByText("the book")).tagName).toBe("STRONG");
    expect(screen.getByRole("heading", { level: 1, name: "Session" })).toBeVisible();
    expect(document.querySelector("[aria-expanded]:not([role=combobox])")).toBeNull();
  });

  it("settles when the enrollments cannot be loaded", async () => {
    api.listEnrollments.mockRejectedValue(new Error("Not allowed"));
    open({ topic: "Daily life", notes: lesson });
    expect(await screen.findByText("No enrollments found for this session.")).toBeVisible();
    expect(screen.getByRole("button", { name: "1 Goals" })).toBeVisible();
  });

  it("adds no lesson for empty notes and still saves attendance", async () => {
    open({ topic: "Daily life", notes: null });
    await screen.findByText("student-1");
    expect(screen.queryByRole("heading", { name: "Lesson" })).not.toBeInTheDocument();
    expect(screen.getByText("Materials")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Save attendance" }));
    await waitFor(() =>
      expect(api.upsertAttendance).toHaveBeenCalledWith("session-1", {
        items: [
          { enrollmentId: "enrollment-1", status: "PRESENT", billable: true, note: undefined },
        ],
      })
    );
  });
});
