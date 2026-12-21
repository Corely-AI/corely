import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  OperationalRequestKindSchema,
  type OperationalRequest,
  type ShiftRequestContext,
} from "@corely/contracts";
import strings from "./requests-copy.json";
import { RequestReview } from "./request-review";
import { RequestDraftFields, formRequestKinds } from "./request-draft-fields";

const copy = strings.en;
const periodId = "0f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
const shiftId = "7f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
const otherShiftId = "2f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";

const swapDraft = {
  kind: "SHIFT_SWAP" as const,
  periodId,
  shiftId,
  publicationVersion: 2,
  policyDocumentId: null,
  counterpartStaffId: "staff-ben",
  counterpartShiftId: otherShiftId,
};

const context: ShiftRequestContext = {
  state: "available",
  periodId,
  periodName: "Week 50",
  timezone: "Europe/Berlin",
  requestedVersion: 2,
  currentVersion: 3,
  shift: {
    id: shiftId,
    date: "2026-12-07",
    startTime: "09:00",
    endTime: "13:00",
    startsAt: "2026-12-07T08:00:00.000Z",
    endsAt: "2026-12-07T12:00:00.000Z",
    label: "Front desk",
  },
  requesterName: "Anna",
  counterpartName: "Ben",
  counterpartShift: null,
};

function request(overrides: Partial<OperationalRequest> = {}): OperationalRequest {
  return {
    id: "3f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f",
    kind: "SHIFT_SWAP",
    status: "SUBMITTED",
    updatedAt: "2026-12-05T10:00:00.000Z",
    draft: swapDraft,
    version: 2,
    createdAt: "2026-12-05T09:00:00.000Z",
    submittedAt: "2026-12-05T10:00:00.000Z",
    withdrawnAt: null,
    attachments: [],
    canReadPolicy: false,
    review: [{ action: "SUBMIT", version: 2, at: "2026-12-05T10:00:00.000Z", note: null }],
    application: null,
    procedure: null,
    actions: { canEdit: false, canWithdraw: false, canDecide: true, canApply: false },
    shiftChange: context,
    ...overrides,
  };
}

function review(value: OperationalRequest) {
  const decide = vi.fn();
  const apply = vi.fn();
  render(
    <RequestReview
      request={value}
      copy={copy}
      locale="en"
      pending={false}
      decide={decide}
      apply={apply}
    />
  );
  return { decide, apply };
}

afterEach(cleanup);

describe("Requests review of shift claims and swaps", () => {
  it("explains that approving applies and publishes the roster change", async () => {
    const { decide } = review(request());
    fireEvent.click(screen.getByRole("button", { name: copy.approve }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(copy.approveShiftConfirm)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: copy.approve }));
    expect(decide).toHaveBeenCalledWith("APPROVE", null);
  });

  it("shows a Shifts refusal with its reason and retries without a time zone", async () => {
    const { apply } = review(
      request({
        status: "APPROVED",
        application: {
          status: "FAILED",
          failure: "REJECTED_BY_SHIFTS",
          shiftsReason: "ROSTER_CHANGED",
        },
        actions: { canEdit: false, canWithdraw: false, canDecide: false, canApply: true },
      })
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(copy.shiftApplicationRejected);
    expect(alert).toHaveTextContent(copy.shiftReasonROSTER_CHANGED);
    expect(screen.queryByLabelText(copy.timezone)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: copy.retryShiftApplication }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(copy.applyShiftConfirm)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: copy.retryShiftApplication }));
    expect(apply).toHaveBeenCalledWith(null);
  });

  it("reports a shift change applied to the roster", () => {
    review(
      request({
        status: "APPROVED",
        application: { status: "APPLIED", at: "2026-12-05T11:00:00.000Z" },
        actions: { canEdit: false, canWithdraw: false, canDecide: false, canApply: false },
      })
    );
    expect(screen.getByRole("status")).toHaveTextContent(copy.shiftApplied);
  });

  it("keeps the time zone step for approved absences", () => {
    review(
      request({
        kind: "ABSENCE",
        status: "APPROVED",
        draft: {
          kind: "ABSENCE",
          firstDay: "2026-12-07",
          lastDay: "2026-12-08",
          reason: "",
          policyDocumentId: null,
        },
        application: { status: "PENDING" },
        actions: { canEdit: false, canWithdraw: false, canDecide: false, canApply: true },
        shiftChange: null,
      })
    );
    expect(screen.getByLabelText(copy.timezone)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: copy.applyAbsence })).toBeInTheDocument();
  });
});

describe("Shift request details", () => {
  it("shows the shifts and participants read-only and flags a republished roster", () => {
    render(
      <RequestDraftFields
        draft={swapDraft}
        change={vi.fn()}
        editable
        copy={copy}
        shiftChange={context}
        locale="en"
      />
    );
    expect(screen.getByText("Week 50 · Europe/Berlin")).toBeInTheDocument();
    expect(screen.getByText(/09:00–13:00 · Front desk/)).toBeInTheDocument();
    expect(screen.getByText("Anna")).toBeInTheDocument();
    expect(screen.getByText("Ben")).toBeInTheDocument();
    expect(screen.getByText(copy.shiftNothingInReturn)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("now version 3");
    // No editable inputs: a shift request is changed by starting a new one from My shifts.
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("says when Shifts cannot describe the request", () => {
    render(
      <RequestDraftFields
        draft={swapDraft}
        change={vi.fn()}
        editable={false}
        copy={copy}
        shiftChange={{ state: "unavailable" }}
      />
    );
    expect(screen.getByRole("status")).toHaveTextContent(copy.shiftUnavailable);
  });

  it("offers only non-shift templates in the Requests form", () => {
    expect(formRequestKinds(OperationalRequestKindSchema.options)).toEqual([
      "ABSENCE",
      "EQUIPMENT",
      "GENERAL",
      "CASH_BOOKKEEPING",
    ]);
  });
});
