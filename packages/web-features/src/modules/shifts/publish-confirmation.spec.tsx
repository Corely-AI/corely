import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { RosterDetail } from "./roster-detail";
import { mockClient, periodId, rosterView } from "./shifts-fixtures";
import { mockPublicationClient, preview } from "./shifts-publication-fixtures";
import type { ShiftsClient } from "./shifts-client";
import type { ShiftsPublicationClient } from "./shifts-publication-client";
import type { ShiftsCoverageClient } from "./coverage-client";
import type { RosterCoverage } from "@corely/contracts";

function setup(
  client: ShiftsClient,
  publication: ShiftsPublicationClient = mockPublicationClient(),
  locale = "en"
) {
  render(
    <MemoryRouter>
      <RosterDetail client={client} periodId={periodId} locale={locale} publication={publication} />
    </MemoryRouter>
  );
  return { client, publication };
}

describe("Publish confirmation", () => {
  it("shows the change summary per staff member and open shifts before publishing", async () => {
    const periodCommand = vi.fn<ShiftsClient["periodCommand"]>(async () =>
      rosterView({ status: "PUBLISHED", publishedVersion: 2, hasUnpublishedChanges: false })
    );
    const { publication } = setup(
      mockClient({ periodCommand, period: vi.fn(async () => rosterView({ publishedVersion: 1 })) })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Publish version" }));
    const dialog = await screen.findByRole("dialog", { name: "Publish version 2?" });
    expect(await within(dialog).findByText("2 new · 1 changed · 1 removed")).toBeInTheDocument();
    const staff = within(dialog).getByRole("list");
    expect(within(staff).getByText("Anna")).toBeInTheDocument();
    expect(within(staff).getByText("1 new · 1 changed")).toBeInTheDocument();
    // Unknown references fall back to the id instead of guessing a name.
    expect(within(staff).getByText("staff-unknown")).toBeInTheDocument();
    expect(within(dialog).getByText(/Open shifts/).parentElement).toHaveTextContent(
      "Open shifts: 1 new"
    );
    expect(publication.publishPreview).toHaveBeenCalledWith(periodId, expect.any(AbortSignal));
    expect(periodCommand).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
    await waitFor(() =>
      expect(periodCommand).toHaveBeenCalledWith(
        "POST",
        `/periods/${periodId}/publish`,
        { version: 3 },
        expect.any(String)
      )
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("cancels without publishing and still allows publishing when the preview fails", async () => {
    const periodCommand = vi.fn<ShiftsClient["periodCommand"]>(async () => rosterView());
    setup(
      mockClient({ periodCommand }),
      mockPublicationClient({ publishPreview: vi.fn().mockRejectedValue({ status: 503 }) })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Publish version" }));
    let dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(periodCommand).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Publish version" }));
    dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("You can still publish");
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(periodCommand).toHaveBeenCalledTimes(1));
  });

  it("explains a first publication and an unaffected staff list in German", async () => {
    setup(
      mockClient(),
      mockPublicationClient({
        publishPreview: vi.fn(async () =>
          preview({
            nextVersion: 1,
            changeSummary: {
              previousVersion: null,
              staff: [],
              openShifts: { added: [], removed: [], changed: [] },
              totals: { added: 0, removed: 0, changed: 0 },
            },
          })
        ),
      }),
      "de"
    );
    fireEvent.click(await screen.findByRole("button", { name: "Version veröffentlichen" }));
    const dialog = await screen.findByRole("dialog", { name: "Version 1 veröffentlichen?" });
    expect(await within(dialog).findByText(/Erste Veröffentlichung/)).toBeInTheDocument();
    expect(within(dialog).getByText("Keine eingeteilte Person ist betroffen.")).toBeInTheDocument();
  });

  it("warns about SHIFT-02 coverage gaps before publishing without blocking it", async () => {
    const totals: RosterCoverage["totals"] = {
      requirements: 3,
      requirementsWithGap: 2,
      required: 6,
      assigned: 3,
      open: 1,
      gap: 3,
      shifts: 5,
      openShifts: 1,
      shiftsWithBlockingConflicts: 1,
      shiftsWithWarnings: 0,
    };
    const coverage: ShiftsCoverageClient = {
      coverage: vi.fn(async () => ({
        periodId,
        periodVersion: 3,
        timezone: "Europe/Berlin",
        evaluatedAt: "2026-12-05T10:00:00.000Z",
        requirements: [],
        shiftConflicts: [],
        totals,
        method: "deterministic-rules" as const,
      })),
      candidates: vi.fn(),
    };
    const periodCommand = vi.fn<ShiftsClient["periodCommand"]>(async () => rosterView());
    render(
      <MemoryRouter>
        <RosterDetail
          client={mockClient({ periodCommand })}
          periodId={periodId}
          locale="en"
          publication={mockPublicationClient()}
          coverageClient={coverage}
        />
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole("button", { name: "Publish version" }));
    const dialog = await screen.findByRole("dialog");
    const warning = await within(dialog).findByText("Coverage check");
    expect(warning.parentElement).toHaveTextContent(
      "3 more staff needed for 2 coverage requirements."
    );
    expect(warning.parentElement).toHaveTextContent("1 assigned shifts have blocking conflicts.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(periodCommand).toHaveBeenCalledTimes(1));
  });
});
