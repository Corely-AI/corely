import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { HiringRegister } from "@corely/contracts";
import { canPersistQuery } from "@corely/web-shared/offline/scope-persister";
import { HiringScreen } from "./hiring-page";
import type { HiringClient } from "./hiring-client";

const register: HiringRegister = {
  canManage: true,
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
    setup("detail", { load: async () => ({ ...register, canManage: false }), download });
    fireEvent.click(await screen.findByText("Casey Test"));
    expect(screen.getByText("Private note")).toBeVisible();
    expect(screen.queryByRole("link", { name: "Edit opening" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add candidate" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Download cv.pdf" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("access");
    expect(screen.queryByText("Private note")).not.toBeInTheDocument();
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
    const command = vi.fn<HiringClient["command"]>().mockRejectedValue({ status: 409 });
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
