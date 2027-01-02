import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type { InitiativeProgressDraft } from "@corely/contracts";
import { InitiativeDetail } from "./initiative-detail";
import {
  callTask,
  initiativeId,
  initiativeView,
  lease,
  mockClient,
  opening,
} from "./initiatives-fixtures";
import type { InitiativesClient } from "./initiatives-client";

const { id, milestoneId, title, status, dueAt } = callTask;
const drafted: InitiativeProgressDraft = {
  status: "drafted",
  checkedAt: "2027-01-21T10:00:00.000Z",
  timezone: "Europe/Berlin",
  milestones: 2,
  reached: 1,
  tasks: { open: 1, completed: 3, overdue: 1 },
  hidden: 2,
  entries: [
    { kind: "task", id, milestoneId, title, status, dueAt, overdue: true },
    { kind: "milestone", ...lease, late: true, tasks: { open: 1, completed: 3, overdue: 1 } },
  ],
};

async function setup(
  draftProgress: InitiativesClient["draftProgress"],
  { canDraft = true, milestones = [lease, opening], locale = "en" } = {}
) {
  const client = mockClient({
    detail: vi.fn(async () => initiativeView({ milestones })),
    draftProgress,
  });
  render(
    <MemoryRouter>
      <InitiativeDetail
        client={client}
        initiativeId={initiativeId}
        locale={locale}
        canDraft={canDraft}
      />
    </MemoryRouter>
  );
  await screen.findByRole("heading", { level: 2, name: "Details" });
  return client;
}
const clipboard = (writeText: (text: string) => Promise<void>) =>
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });

describe("Initiative progress draft", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("drafts on request, cites its sources and is shared only by copying", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    clipboard(writeText);
    const draftProgress = vi.fn(async () => drafted);
    const client = await setup(draftProgress);
    expect(draftProgress).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Draft a summary" }));
    const summary = within(await screen.findByRole("region", { name: "Progress summary" }));
    expect(await summary.findByRole("link", { name: "Call the landlord" })).toHaveAttribute(
      "href",
      `/tasks?task=${callTask.id}`
    );
    expect(summary.getByRole("link", { name: "Sign lease" })).toHaveAttribute(
      "href",
      `/#milestone-${lease.id}`
    );
    expect(writeText).not.toHaveBeenCalled();
    fireEvent.click(summary.getByRole("button", { name: "Copy text" }));
    expect(await summary.findByText("Copied.")).toBeInTheDocument();
    expect(writeText.mock.calls[0][0].replace(/\u202f/g, " ")).toBe(
      [
        "Milestones reached: 1 of 2 · Tasks: Open: 1 · Overdue: 1 · Completed: 3",
        "- Task “Call the landlord”: Overdue · Due: Jan 20, 2027, 10:00 AM",
        "- Milestone “Sign lease”: Target date passed · Target date: Feb 1, 2027 · Tasks: Open: 1 · Overdue: 1 · Completed: 3",
        "Linked tasks not included, because the author has no access to them: 2",
        "As of Jan 21, 2027, 11:00 AM",
      ].join("\n")
    );
    // No person is named, and nothing was written.
    expect(writeText.mock.calls[0][0]).not.toContain(callTask.ownerName);
    expect(client.command).not.toHaveBeenCalled();
    expect(client.createTask).not.toHaveBeenCalled();
  });

  it("says when the text could not be copied", async () => {
    clipboard(async () => Promise.reject(new Error("denied")));
    await setup(vi.fn(async () => drafted));
    fireEvent.click(screen.getByRole("button", { name: "Draft a summary" }));
    fireEvent.click(await screen.findByRole("button", { name: "Copy text" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not copy");
  });

  it.each([
    ["insufficient", "There is not enough to summarize yet."],
    ["changed", "Something changed while the draft was prepared."],
    ["unavailable", "The assistant is not available."],
  ] as const)("explains the state %s and keeps the progress visible", async (status, text) => {
    await setup(vi.fn(async () => ({ status })));
    fireEvent.click(screen.getByRole("button", { name: "Draft a summary" }));
    expect(await screen.findByText(new RegExp(text))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Draft again" })).toBeEnabled();
    expect(screen.getByText("Milestones reached: 1 of 2")).toBeInTheDocument();
  });

  it("treats a failed request as unavailable and clears the page when access is lost", async () => {
    const draftProgress = vi
      .fn<InitiativesClient["draftProgress"]>()
      .mockRejectedValueOnce({ status: 500 })
      .mockRejectedValueOnce({ status: 404 });
    await setup(draftProgress);
    fireEvent.click(screen.getByRole("button", { name: "Draft a summary" }));
    fireEvent.click(await screen.findByRole("button", { name: "Draft again" }));
    await waitFor(() => expect(screen.queryByText("Sign lease")).not.toBeInTheDocument());
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("is offered only with the assistant and at least one milestone", async () => {
    const draftProgress = vi.fn(async () => drafted);
    await setup(draftProgress, { canDraft: false });
    expect(screen.queryByRole("region", { name: "Progress summary" })).toBeNull();
  });

  it("shows no summary section without milestones", async () => {
    await setup(
      vi.fn(async () => drafted),
      { milestones: [] }
    );
    expect(screen.queryByRole("region", { name: "Progress summary" })).toBeNull();
  });

  it("names tasks as left out when the author cannot use them", async () => {
    await setup(
      vi.fn(async () => ({
        ...drafted,
        tasks: null,
        hidden: 0,
        entries: [{ kind: "milestone" as const, ...lease, late: false, tasks: null }],
      })),
      { locale: "de" }
    );
    fireEvent.click(screen.getByRole("button", { name: "Zusammenfassung entwerfen" }));
    expect(await screen.findByText(/^Aufgaben sind nicht enthalten/)).toBeInTheDocument();
  });
});
