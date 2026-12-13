import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type { RosterCoverage, ShiftCandidateList, ShiftConflict } from "@corely/contracts";
import { RosterDetail } from "./roster-detail";
import type { ShiftsCoverageClient } from "./coverage-client";
import type { ShiftsClient } from "./shifts-client";
import { mockClient, periodId, rosterView } from "./shifts-fixtures";

const shiftA = "7f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
const shiftB = "8f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
const requirementId = "bf1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";

const absence: ShiftConflict = {
  code: "APPROVED_ABSENCE",
  severity: "BLOCKING",
  message: "Overlaps an approved absence recorded in People",
  source: { type: "people.absence", id: "absence-1", periodId: null },
  startsAt: "2026-12-07T12:00:00.000Z",
  endsAt: "2026-12-07T16:00:00.000Z",
};
const outside: ShiftConflict = {
  code: "OUTSIDE_WORKING_PATTERN",
  severity: "WARNING",
  message: "Part of the shift is outside the published working hours",
  source: { type: "people.working-pattern", id: "staff-ben", periodId: null },
  startsAt: "2026-12-09T04:00:00.000Z",
  endsAt: "2026-12-09T05:00:00.000Z",
};
const overlapElsewhere: ShiftConflict = {
  code: "OVERLAP",
  severity: "BLOCKING",
  message: "Overlaps another planned shift of the same staff member",
  source: { type: "shifts.shift", id: "other-shift", periodId: "other-period" },
  startsAt: "2026-12-08T21:00:00.000Z",
  endsAt: "2026-12-08T23:00:00.000Z",
};

const coverage = (overrides: Partial<RosterCoverage> = {}): RosterCoverage => ({
  periodId,
  periodVersion: 3,
  timezone: "Europe/Berlin",
  evaluatedAt: "2026-12-05T10:00:00.000Z",
  requirements: [
    {
      requirementId,
      date: "2026-12-07",
      startTime: "09:00",
      endTime: "17:00",
      startsAt: "2026-12-07T08:00:00.000Z",
      endsAt: "2026-12-07T16:00:00.000Z",
      label: "Front desk",
      required: 2,
      assigned: 0,
      blocked: 1,
      open: 0,
      gap: 2,
      surplus: 0,
      status: "UNDERSTAFFED",
      assignedShiftIds: [],
      blockedShiftIds: [shiftA],
      openShiftIds: [],
    },
  ],
  shiftConflicts: [{ shiftId: shiftA, staffId: "staff-anna", conflicts: [absence] }],
  totals: {
    requirements: 1,
    requirementsWithGap: 1,
    required: 2,
    assigned: 0,
    open: 0,
    gap: 2,
    shifts: 2,
    openShifts: 1,
    shiftsWithBlockingConflicts: 1,
    shiftsWithWarnings: 0,
  },
  method: "deterministic-rules",
  ...overrides,
});
const candidates: ShiftCandidateList = {
  periodId,
  periodVersion: 3,
  shiftId: shiftB,
  evaluatedAt: "2026-12-05T10:00:00.000Z",
  items: [
    {
      staffId: "staff-cara",
      displayName: "Cara",
      current: false,
      eligible: true,
      assignable: true,
      conflicts: [],
    },
    {
      staffId: "staff-ben",
      displayName: "Ben",
      current: false,
      eligible: true,
      assignable: true,
      conflicts: [outside],
    },
    {
      staffId: "staff-anna",
      displayName: "Anna",
      current: false,
      eligible: true,
      assignable: false,
      conflicts: [overlapElsewhere],
    },
  ],
};

function coverageClient(overrides: Partial<ShiftsCoverageClient> = {}): ShiftsCoverageClient {
  return {
    coverage: vi.fn(async () => coverage()),
    candidates: vi.fn(async () => candidates),
    ...overrides,
  };
}

function setup(client: ShiftsClient, coverageApi: ShiftsCoverageClient, locale = "en") {
  render(
    <MemoryRouter>
      <RosterDetail
        client={client}
        coverageClient={coverageApi}
        periodId={periodId}
        locale={locale}
      />
    </MemoryRouter>
  );
  return { client, coverageApi };
}

describe("Coverage panel", () => {
  it("offers a reload when a completed coverage read belongs to a newer roster", async () => {
    const period = vi
      .fn<ShiftsClient["period"]>()
      .mockResolvedValueOnce(rosterView({ version: 3 }))
      .mockResolvedValue(rosterView({ version: 4 }));
    setup(
      mockClient({ period }),
      coverageClient({ coverage: vi.fn(async () => coverage({ periodVersion: 4 })) })
    );
    const panel = within(await screen.findByRole("region", { name: "Coverage" }));
    expect(await panel.findByRole("alert")).toHaveTextContent("Someone changed this roster");
    expect(panel.queryByText("Checking coverage…")).not.toBeInTheDocument();
    fireEvent.click(panel.getByRole("button", { name: "Reload and re-check" }));
    expect(await panel.findByRole("region", { name: "Conflicts to resolve" })).toBeInTheDocument();
    expect(panel.queryByRole("alert")).not.toBeInTheDocument();
    expect(period).toHaveBeenCalledTimes(2);
  });

  it("shows gaps, totals and neutral conflict explanations without absence reasons", async () => {
    setup(mockClient(), coverageClient());
    const panel = await screen.findByRole("region", { name: "Coverage" });
    expect(await within(panel).findByText("2 missing")).toBeInTheDocument();
    expect(within(panel).getByText("0 of 2 staffed")).toBeInTheDocument();
    expect(within(panel).getByText("1 blocked")).toBeInTheDocument();
    const conflicts = within(panel).getByRole("region", { name: "Conflicts to resolve" });
    expect(
      within(conflicts).getByText(/Approved absence recorded in People \(reason not shown\)/)
    ).toBeInTheDocument();
    expect(within(conflicts).getByText("Blocks assignment")).toBeInTheDocument();
    expect(panel.textContent).not.toMatch(/sick|vacation|diagnosis/i);
    const open = within(panel).getByRole("region", { name: "Open shifts" });
    expect(within(open).getByRole("button", { name: /Assign: .*Night cover/ })).toBeEnabled();
  });

  it("is read-only for users without manage permission", async () => {
    setup(
      mockClient({
        period: vi.fn(async () => rosterView({ access: { canManage: false, canPublish: false } })),
      }),
      coverageClient()
    );
    const panel = await screen.findByRole("region", { name: "Coverage" });
    await within(panel).findByText("2 missing");
    for (const name of ["Edit requirements", "Eligibility", "Change staff"]) {
      expect(within(panel).queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(within(panel).queryByRole("button", { name: /Assign/ })).not.toBeInTheDocument();
  });

  it("assigns with blocked people disabled and warnings acknowledged, then re-checks", async () => {
    const periodCommand = vi.fn(async () => rosterView({ version: 4 }));
    const { coverageApi } = setup(mockClient({ periodCommand }), coverageClient());
    fireEvent.click(await screen.findByRole("button", { name: /Assign: .*Night cover/ }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Cara");
    expect(within(dialog).getByRole("radio", { name: /Anna/ })).toBeDisabled();
    expect(
      within(dialog).getByText("Overlaps this person's shift in another roster")
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("radio", { name: /Ben/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Assign" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Confirm that you reviewed the warnings."
    );
    expect(periodCommand).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /reviewed the warnings/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Assign" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(periodCommand).toHaveBeenCalledWith(
      "POST",
      `/periods/${periodId}/shifts/${shiftB}/assign`,
      { version: 3, staffId: "staff-ben", acknowledgeWarnings: true },
      expect.any(String)
    );
    // The new draft version triggers a fresh deterministic evaluation.
    await waitFor(() => expect(coverageApi.coverage).toHaveBeenCalledTimes(2));
  });

  it("requires a reload after a stale save and re-checks candidates", async () => {
    const period = vi
      .fn<ShiftsClient["period"]>()
      .mockResolvedValueOnce(rosterView())
      .mockResolvedValueOnce(rosterView({ version: 5 }));
    const periodCommand = vi.fn(async () =>
      Promise.reject({ status: 409, body: { code: "Shifts:STALE_VERSION" } })
    );
    const { coverageApi } = setup(mockClient({ period, periodCommand }), coverageClient());
    fireEvent.click(await screen.findByRole("button", { name: /Assign: .*Night cover/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(await within(dialog).findByRole("radio", { name: /Cara/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Assign" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("roster changed");
    expect(within(dialog).getByRole("button", { name: "Assign" })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reload and re-check" }));
    await waitFor(() => expect(period).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(coverageApi.candidates).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: "Assign" })).toBeEnabled()
    );
  });

  it("shows the server's conflicts when a save is blocked on re-check", async () => {
    const periodCommand = vi.fn(async () =>
      Promise.reject({
        status: 409,
        body: { code: "Shifts:ASSIGNMENT_BLOCKED", data: { conflicts: [absence] } },
      })
    );
    setup(mockClient({ periodCommand }), coverageClient());
    fireEvent.click(await screen.findByRole("button", { name: /Assign: .*Night cover/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(await within(dialog).findByRole("radio", { name: /Cara/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Assign" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("The assignment is blocked:");
    expect(alert).toHaveTextContent("Approved absence recorded in People (reason not shown)");
  });

  it("edits coverage requirements with the expected version", async () => {
    const periodCommand = vi.fn(async () => rosterView({ version: 4 }));
    setup(
      mockClient({ periodCommand }),
      coverageClient({ coverage: vi.fn(async () => coverage({ requirements: [] })) })
    );
    expect(await screen.findByText("No coverage requirements yet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit requirements" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Add requirement" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Each requirement needs");
    fireEvent.change(within(dialog).getByLabelText("Position or role"), {
      target: { value: "Night cover" },
    });
    fireEvent.change(within(dialog).getByLabelText("Start"), { target: { value: "22:00" } });
    fireEvent.change(within(dialog).getByLabelText(/^End/), { target: { value: "06:00" } });
    fireEvent.change(within(dialog).getByLabelText("People needed"), { target: { value: "2" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(periodCommand).toHaveBeenCalledWith(
      "PATCH",
      `/periods/${periodId}/coverage-requirements`,
      {
        version: 3,
        requirements: [
          {
            date: "2026-12-07",
            startTime: "22:00",
            endTime: "06:00",
            label: "Night cover",
            required: 2,
          },
        ],
      },
      expect.any(String)
    );
  });

  it("lets the shift editor acknowledge server warnings for a staffed shift", async () => {
    const periodCommand = vi
      .fn<ShiftsClient["periodCommand"]>()
      .mockRejectedValueOnce({
        status: 409,
        body: { code: "Shifts:WARNINGS_UNACKNOWLEDGED", data: { conflicts: [outside] } },
      })
      .mockResolvedValueOnce(rosterView({ version: 4 }));
    setup(mockClient({ periodCommand }), coverageClient());
    fireEvent.click((await screen.findAllByRole("button", { name: "Edit shift" }))[0]);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save shift" }));
    expect(await within(dialog).findByText("Outside published working hours")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Acknowledge warnings and save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(periodCommand.mock.calls[1][2]).toMatchObject({ version: 3, acknowledgeWarnings: true });
    expect(periodCommand.mock.calls[0][2]).not.toHaveProperty("acknowledgeWarnings");
  });

  it("requires a fresh warning after edited shift values are saved", async () => {
    const periodCommand = vi
      .fn<ShiftsClient["periodCommand"]>()
      .mockRejectedValueOnce({
        status: 409,
        body: { code: "Shifts:WARNINGS_UNACKNOWLEDGED", data: { conflicts: [outside] } },
      })
      .mockResolvedValueOnce(rosterView({ version: 4 }));
    setup(mockClient({ periodCommand }), coverageClient());
    fireEvent.click((await screen.findAllByRole("button", { name: "Edit shift" }))[0]);
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Save shift" }));
    const acknowledge = { name: "Acknowledge warnings and save" };
    expect(await dialog.findByRole("button", acknowledge)).toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText(/^End/), { target: { value: "16:00" } });
    expect(dialog.queryByRole("button", acknowledge)).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Save shift" }));
    await waitFor(() => expect(periodCommand).toHaveBeenCalledTimes(2));
    expect(periodCommand.mock.calls[1][2]).toMatchObject({ shift: { endTime: "16:00" } });
    expect(periodCommand.mock.calls[1][2]).not.toHaveProperty("acknowledgeWarnings");
  });

  it("offers a retry when coverage cannot be checked", async () => {
    const check = vi
      .fn<ShiftsCoverageClient["coverage"]>()
      .mockRejectedValueOnce({ status: 503 })
      .mockResolvedValueOnce(coverage());
    setup(mockClient(), coverageClient({ coverage: check }));
    const panel = await screen.findByRole("region", { name: "Coverage" });
    expect(await within(panel).findByRole("alert")).toHaveTextContent("Could not check coverage.");
    fireEvent.click(within(panel).getByRole("button", { name: "Retry" }));
    expect(await within(panel).findByText("2 missing")).toBeInTheDocument();
  });

  it.each([
    ["de", "Besetzung", "2 fehlen"],
    ["vi", "Mức độ đủ người", "thiếu 2"],
  ])("renders coverage copy in %s", async (locale, heading, gap) => {
    setup(mockClient(), coverageClient(), locale);
    const panel = await screen.findByRole("region", { name: heading });
    expect(await within(panel).findByText(gap)).toBeInTheDocument();
  });
});
