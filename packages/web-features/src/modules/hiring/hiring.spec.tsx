import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { HiringRegister } from "@corely/contracts";
import { canPersistQuery } from "@corely/web-shared/offline/scope-persister";
import { HiringScreen } from "./hiring-page";
import type { HiringClient } from "./hiring-client";

const register: HiringRegister = {
  canManage: true,
  canHandoff: true,
  retentionDays: 30,
  members: [
    { id: "manager", name: "Kai Example" },
    { id: "owner", name: "Taylor Example" },
  ],
  openings: [
    {
      id: "one",
      version: 1,
      title: "Team lead",
      stages: ["applied", "screening", "interview", "final"],
      ownerId: "owner",
      managerId: "manager",
      status: "open",
    },
  ],
  candidates: [
    {
      id: "candidate",
      version: 1,
      openingId: "one",
      name: "Casey Test",
      retentionAt: null,
      staffId: null,
      stage: "applied",
      interviews: [],
      history: [],
      decision: null,
      email: "casey@example.test",
      phone: "",
      source: "Referral",
      notes: "Private note",
      documents: [{ id: "cv", filename: "cv.pdf" }],
    },
  ],
};
function setup(
  view: "list" | "create" | "detail" | "edit",
  client: Partial<HiringClient> = {},
  locale = "en"
) {
  const queryClient = new QueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <HiringScreen
          client={{ load: async () => register, command: vi.fn(), download: vi.fn(), ...client }}
          scope="test"
          view={view}
          locale={locale}
          openingId={["detail", "edit"].includes(view) ? "one" : undefined}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return queryClient;
}
describe("Hiring", () => {
  it("keeps candidate details out of the list and offline snapshot", async () => {
    const queryClient = setup("list");
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(await screen.findByRole("link", { name: "Team lead" })).toHaveAttribute(
      "href",
      "/hiring/one"
    );
    expect(screen.queryByText("Casey Test")).not.toBeInTheDocument();
    expect(queryClient.getQueryCache().getAll().filter(canPersistQuery)).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "archived" } });
    expect(screen.getByText("No matching openings")).toBeInTheDocument();
  });
  it("shows a localized error and retries to an empty workspace", async () => {
    const load = vi
      .fn<HiringClient["load"]>()
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValue({ ...register, openings: [], candidates: [] });
    setup("list", { load }, "vi");
    expect(await screen.findByRole("alert")).toHaveTextContent("Không thể tải");
    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByRole("link", { name: "Thêm vị trí" })).toHaveAttribute(
      "href",
      "/hiring/new"
    );
  });
  it("denies an unauthorized register without a create action", async () => {
    setup("list", { load: async () => Promise.reject({ status: 403 }) }, "de");
    expect(await screen.findByRole("alert")).toHaveTextContent("keinen Zugriff");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
  it("supports read-only inspection and hides the register on loss of file access", async () => {
    const download = vi.fn<HiringClient["download"]>().mockRejectedValue({ status: 403 });
    const client = setup("detail", {
      load: async () => ({ ...register, canManage: false }),
      download,
    });
    fireEvent.click(await screen.findByText("Casey Test"));
    expect(screen.getByText("Private note")).toBeVisible();
    expect(screen.queryByRole("link", { name: "Edit opening" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add candidate" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Download cv.pdf" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("access");
    expect(screen.queryByText("Private note")).not.toBeInTheDocument();
    expect(client.getQueriesData({ queryKey: ["hiring"] }).some(([, data]) => Boolean(data))).toBe(
      false
    );
  });
  it("preserves input, reuses the retry key and handles a duplicate contact", async () => {
    const command = vi
      .fn<HiringClient["command"]>()
      .mockRejectedValueOnce({ status: 503 })
      .mockRejectedValue({ status: 409, code: "Hiring:DUPLICATE_CONTACT" });
    setup("detail", { command });
    fireEvent.click(await screen.findByRole("button", { name: "Add candidate" }));
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Taylor Test" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "Taylor@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Save candidate" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("try again");
    fireEvent.click(screen.getByRole("button", { name: "Save candidate" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already exists");
    expect(command.mock.calls[0][1]).toEqual(command.mock.calls[1][1]);
    expect(JSON.parse(command.mock.calls[0][0])).toMatchObject({
      type: "addCandidate",
      openingId: "one",
      email: "taylor@example.test",
    });
    expect(screen.getByLabelText("Full name")).toHaveValue("Taylor Test");
  });
  it("keeps an opening draft through a failed background read and retry", async () => {
    const load = vi
      .fn<HiringClient["load"]>()
      .mockResolvedValueOnce(register)
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValue(register);
    const client = setup("edit", { load });
    fireEvent.change(await screen.findByLabelText("Job title"), {
      target: { value: "Local role" },
    });
    await act(async () => {
      await client.refetchQueries({ queryKey: ["hiring"] });
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("load Hiring");
    expect(screen.getByLabelText("Job title")).toHaveValue("Local role");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(screen.getByLabelText("Job title")).toHaveValue("Local role");
  });
  it("keeps the opening draft and original version until explicit reload", async () => {
    const update = {
      ...register,
      openings: [{ ...register.openings[0], version: 2, title: "New role" }],
    };
    const command = vi
      .fn<HiringClient["command"]>()
      .mockRejectedValue({ status: 409, body: { code: "Hiring:STALE_VERSION" } });
    const client = setup("edit", {
      command,
      load: vi.fn<HiringClient["load"]>().mockResolvedValueOnce(register).mockResolvedValue(update),
    });
    fireEvent.change(await screen.findByLabelText("Job title"), {
      target: { value: "Local role" },
    });
    act(() => {
      client.setQueriesData({ queryKey: ["hiring"] }, update);
    });
    await screen.findByRole("alert");
    expect(screen.getByLabelText("Job title")).toHaveValue("Local role");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(JSON.parse(command.mock.calls[0][0])).toMatchObject({ title: "Local role", version: 1 });
    await waitFor(() => expect(screen.getByRole("button", { name: "Reload" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(screen.getByLabelText("Job title")).toHaveValue("New role");
  });
  it("keeps the candidate dialog and distinguishes a closed opening from a duplicate contact", async () => {
    const command = vi
      .fn<HiringClient["command"]>()
      .mockRejectedValue({ status: 409, body: { code: "Hiring:OPENING_CLOSED" } });
    const client = setup("detail", {
      command,
      load: vi
        .fn<HiringClient["load"]>()
        .mockResolvedValueOnce({ ...register, candidates: [] })
        .mockResolvedValue(register),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Add candidate" }));
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Local candidate" } });
    act(() => {
      client.setQueriesData({ queryKey: ["hiring"] }, register);
    });
    await screen.findByText("Casey Test");
    expect(screen.getByLabelText("Full name")).toHaveValue("Local candidate");
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "local@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Save candidate" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("opening is closed");
  });
  it("replays the original uncertain upload and rebases only after a stale version", async () => {
    const update = { ...register, candidates: [{ ...register.candidates[0], version: 2 }] };
    const command = vi
      .fn<HiringClient["command"]>()
      .mockRejectedValueOnce({ status: 503 })
      .mockRejectedValueOnce({ status: 409, body: { code: "Hiring:STALE_VERSION" } })
      .mockRejectedValue({ status: 409, body: { code: "Hiring:DOCUMENT_LIMIT" } });
    const client = setup("detail", {
      command,
      load: vi.fn<HiringClient["load"]>().mockResolvedValueOnce(register).mockResolvedValue(update),
    });
    fireEvent.click(await screen.findByText("Casey Test"));
    const input = screen.getByLabelText(/Upload PDF/);
    fireEvent.change(input, {
      target: { files: [new File(["%PDF-1.4"], "example.pdf", { type: "application/pdf" })] },
    });
    const form = input.closest("form");
    if (!form) {
      throw new Error("Missing PDF upload form");
    }
    const submit = () => fireEvent.submit(form);
    submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("try again");
    act(() => {
      client.setQueriesData({ queryKey: ["hiring"] }, update);
    });
    await waitFor(() => expect(input).toBeEnabled());
    submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("record changed");
    expect(command.mock.calls[1].slice(0, 2)).toEqual(command.mock.calls[0].slice(0, 2));
    expect(JSON.parse(command.mock.calls[1][0]).version).toBe(1);
    await waitFor(() => expect(input).toBeEnabled());
    submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("30 documents");
    expect(screen.queryByRole("button", { name: "Reload" })).not.toBeInTheDocument();
    expect(JSON.parse(command.mock.calls[2][0]).version).toBe(2);
    expect(command.mock.calls[2][1]).not.toBe(command.mock.calls[1][1]);
  });
  it("sends the version when archiving a closed opening and prevents reopening", async () => {
    const command = vi.fn<HiringClient["command"]>().mockResolvedValue({ id: "one" });
    setup("edit", {
      load: async () => ({
        ...register,
        openings: [{ ...register.openings[0], status: "closed" }],
      }),
      command,
    });
    const status = await screen.findByLabelText("Status");
    expect(screen.queryByRole("option", { name: "Open" })).not.toBeInTheDocument();
    fireEvent.change(status, { target: { value: "archived" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
    expect(JSON.parse(command.mock.calls[0][0])).toMatchObject({
      id: "one",
      version: 1,
      type: "editOpening",
      status: "archived",
    });
  });
});

describe("Candidate progress", () => {
  it("offers only the next stage and retires stale controls after a version conflict", async () => {
    const candidate = register.candidates[0];
    const load = vi
      .fn<HiringClient["load"]>()
      .mockResolvedValueOnce(register)
      .mockResolvedValue({
        ...register,
        candidates: [{ ...candidate, version: 2, stage: "screening" }],
      });
    const command = vi
      .fn<HiringClient["command"]>()
      .mockRejectedValue({ status: 409, body: { code: "Hiring:STALE_VERSION" } });
    setup("detail", { load, command });
    fireEvent.click(await screen.findByText("Casey Test"));
    expect(screen.queryByRole("button", { name: "Move to Interview" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Move to Screening" }));
    expect(await screen.findByRole("button", { name: "Move to Interview" })).toBeInTheDocument();
    expect(JSON.parse(command.mock.calls[0][0])).toEqual({
      type: "move",
      id: "candidate",
      version: 1,
      stage: "screening",
    });
  });
  it("records interview logistics only, with at least one interviewer and local time converted to an instant", async () => {
    const command = vi.fn<HiringClient["command"]>().mockResolvedValue({ id: "candidate" });
    setup("detail", { command });
    fireEvent.click(await screen.findByText("Casey Test"));
    fireEvent.click(screen.getByRole("button", { name: "Schedule interview" }));
    const date = "2099-04-04T09:30";
    fireEvent.change(screen.getByLabelText("Date and time"), { target: { value: date } });
    fireEvent.change(screen.getByLabelText("Location or meeting link"), {
      target: { value: "Room One" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save interview" }));
    expect(command).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Choose at least one interviewer");
    fireEvent.click(screen.getByRole("checkbox", { name: "Kai Example" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save interview" }));
    await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
    expect(JSON.parse(command.mock.calls[0][0])).toEqual({
      type: "schedule",
      id: "candidate",
      version: 1,
      at: new Date(date).toISOString(),
      location: "Room One",
      interviewerIds: ["manager"],
    });
  });
  it("reports the interview limit without misleading reload advice", async () => {
    const command = vi
      .fn<HiringClient["command"]>()
      .mockRejectedValue({ status: 409, body: { code: "Hiring:INTERVIEW_LIMIT" } });
    setup("detail", { command });
    fireEvent.click(await screen.findByText("Casey Test"));
    fireEvent.click(screen.getByRole("button", { name: "Schedule interview" }));
    fireEvent.change(screen.getByLabelText("Date and time"), {
      target: { value: "2099-04-04T09:30" },
    });
    fireEvent.change(screen.getByLabelText("Location or meeting link"), {
      target: { value: "Room One" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Kai Example" }));
    fireEvent.click(screen.getByRole("button", { name: "Save interview" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("50 interviews");
    expect(screen.queryByRole("button", { name: "Reload" })).not.toBeInTheDocument();
  });
  it("distinguishes an existing human decision from a stale version", async () => {
    const command = vi
      .fn<HiringClient["command"]>()
      .mockRejectedValue({ status: 409, body: { code: "Hiring:ALREADY_DECIDED" } });
    setup("detail", { command });
    fireEvent.click(await screen.findByText("Casey Test"));
    fireEvent.click(screen.getByRole("button", { name: "Move to Screening" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "decision has already been recorded"
    );
    expect(screen.queryByRole("button", { name: "Reload" })).not.toBeInTheDocument();
  });
  it("requires a human choice and confirmation, and shows who decided", async () => {
    const decision = {
      at: "2027-01-01T10:00:00.000Z",
      actorId: "manager",
      actorName: "Kai Reviewer",
      outcome: "hired" as const,
    };
    const load = vi
      .fn<HiringClient["load"]>()
      .mockResolvedValueOnce(register)
      .mockResolvedValue({
        ...register,
        candidates: [{ ...register.candidates[0], decision, version: 2 }],
      });
    const command = vi.fn<HiringClient["command"]>().mockResolvedValue({ id: "candidate" });
    setup("detail", { load, command });
    fireEvent.click(await screen.findByText("Casey Test"));
    fireEvent.click(screen.getByRole("button", { name: "Record decision" }));
    expect(screen.getByLabelText("Outcome")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Outcome"), { target: { value: "hired" } });
    expect(command).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm decision" }));
    expect(await screen.findByText("Kai Reviewer")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Record decision" })).not.toBeInTheDocument();
    expect(command).toHaveBeenCalledTimes(1);
    expect(JSON.parse(command.mock.calls[0][0])).toEqual({
      type: "decide",
      id: "candidate",
      version: 1,
      outcome: "hired",
    });
  });
});

describe("Hiring retention and People", () => {
  it("creates a prefilled staff profile only after confirmation and sends no application details", async () => {
    const candidate = {
      ...register.candidates[0],
      decision: {
        outcome: "hired" as const,
        actorId: "owner",
        actorName: "Taylor Example",
        at: "2027-01-01T10:00:00.000Z",
      },
      retentionAt: "2027-01-31T10:00:00.000Z",
    };
    const load = vi
      .fn<HiringClient["load"]>()
      .mockResolvedValueOnce({
        ...register,
        openings: [{ ...register.openings[0], status: "archived" }],
        candidates: [candidate],
      })
      .mockResolvedValue({
        ...register,
        candidates: [{ ...candidate, staffId: "staff123", version: 2 }],
      });
    const command = vi.fn<HiringClient["command"]>().mockResolvedValue({ id: "candidate" });
    setup("detail", { load, command });
    fireEvent.click(await screen.findByText("Casey Test"));
    fireEvent.click(screen.getByRole("button", { name: "Create staff profile" }));
    expect(screen.getByLabelText("Display name")).toHaveValue("Casey Test");
    expect(screen.getByLabelText("Job title")).toHaveValue("Team lead");
    expect(command).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Casey Example" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm creation" }));
    expect(await screen.findByRole("link", { name: "View staff profile" })).toHaveAttribute(
      "href",
      "/people/staff/staff123"
    );
    expect(JSON.parse(command.mock.calls[0][0])).toEqual({
      type: "handoff",
      id: "candidate",
      version: 1,
      displayName: "Casey Example",
      jobTitle: "Team lead",
      confirmed: true,
    });
  });
  it("requires explicit confirmation to erase an active application", async () => {
    const command = vi.fn<HiringClient["command"]>().mockResolvedValue({ id: "candidate" });
    const load = vi
      .fn<HiringClient["load"]>()
      .mockResolvedValueOnce(register)
      .mockResolvedValue({ ...register, candidates: [] });
    setup("detail", { load, command });
    fireEvent.click(await screen.findByText("Casey Test"));
    expect(screen.queryByRole("button", { name: "Create staff profile" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete candidate data" }));
    expect(command).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    expect(await screen.findByText("No candidates yet")).toBeInTheDocument();
    expect(screen.queryByText("Private note")).not.toBeInTheDocument();
    expect(JSON.parse(command.mock.calls[0][0])).toEqual({
      type: "erase",
      id: "candidate",
      version: 1,
      confirmed: true,
    });
  });
  it("evicts expired private data from an open screen on the server clock", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      const client = setup("detail", {
        load: async () => ({
          ...register,
          serverNow: "2099-01-01T10:00:00.000Z",
          candidates: [{ ...register.candidates[0], retentionAt: "2099-01-01T10:00:02.000Z" }],
        }),
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
      expect(screen.getByText("Casey Test")).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1600);
      });
      expect(screen.queryByText("Casey Test")).not.toBeInTheDocument();
      expect(JSON.stringify(client.getQueriesData({ queryKey: ["hiring"] }))).not.toContain(
        "Private note"
      );
    } finally {
      vi.useRealTimers();
    }
  });
  it("withholds People links and reloads after an uncertain erasure", async () => {
    const command = vi.fn<HiringClient["command"]>().mockRejectedValue({ status: 503 });
    const load = vi
      .fn<HiringClient["load"]>()
      .mockResolvedValueOnce({
        ...register,
        canHandoff: false,
        candidates: [{ ...register.candidates[0], staffId: "staff123" }],
      })
      .mockResolvedValue({ ...register, candidates: [] });
    setup("detail", { load, command });
    fireEvent.click(await screen.findByText("Casey Test"));
    expect(screen.queryByRole("link", { name: "View staff profile" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete candidate data" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    expect(await screen.findByText("No candidates yet")).toBeInTheDocument();
    expect(screen.queryByText("Private note")).not.toBeInTheDocument();
    expect(command).toHaveBeenCalledTimes(1);
  });
  it("shows and updates the workspace retention period", async () => {
    const command = vi.fn<HiringClient["command"]>().mockResolvedValue({ id: "setting" });
    setup("list", { command });
    fireEvent.click(await screen.findByRole("button", { name: "Retention settings" }));
    expect(screen.getByLabelText("Retention days")).toHaveValue(30);
    fireEvent.change(screen.getByLabelText("Retention days"), { target: { value: "90" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
    expect(JSON.parse(command.mock.calls[0][0])).toEqual({ type: "setRetention", days: 90 });
  });
});
