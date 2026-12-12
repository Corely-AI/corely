import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MyShifts } from "./my-shifts";
import { mockPublicationClient } from "./shifts-publication-fixtures";
import { periodId } from "./shifts-fixtures";
import {
  benShiftId,
  mockRequestsClient,
  myShiftId,
  openShiftId,
  requestId,
  submittedRequest,
} from "./shift-requests-fixtures";
import {
  ShiftRequestNotSubmitted,
  createShiftRequestsClient,
  type ShiftRequestsClient,
} from "./shift-requests-client";

function setup<T extends ShiftRequestsClient | undefined>(requests: T, locale = "en"): T {
  render(
    <MyShifts
      client={mockPublicationClient()}
      requests={requests}
      locale={locale}
      today="2026-12-07"
    />
  );
  return requests;
}

/** The list item around `element` (a shift card). */
function cardOf(element: HTMLElement): HTMLElement {
  const card = element.closest("li");
  if (!card) {
    throw new Error("Shift card not found");
  }
  return card;
}

const claimDraft = {
  kind: "SHIFT_CLAIM",
  periodId,
  shiftId: openShiftId,
  publicationVersion: 2,
  policyDocumentId: null,
} as const;

describe("Shift claims and swaps from My shifts", () => {
  it("claims an open shift after confirming and links to the submitted request", async () => {
    const requests = setup(mockRequestsClient());
    const section = await screen.findByRole("region", { name: "Open shifts you can take" });
    const item = cardOf(await within(section).findByText("Bar"));
    expect(requests.openShifts).toHaveBeenCalledWith(
      { from: "2026-12-07", to: "2026-12-20" },
      expect.any(AbortSignal)
    );
    expect(within(item).getByText(/outside your working hours/)).toBeInTheDocument();

    fireEvent.click(within(item).getByRole("button", { name: "Claim shift" }));
    expect(within(item).getByText(/Send a claim for this shift/)).toBeInTheDocument();
    fireEvent.click(within(item).getByRole("button", { name: "Send request" }));

    expect(await within(item).findByRole("status")).toHaveTextContent("Request sent");
    expect(within(item).getByRole("link", { name: "Open request" })).toHaveAttribute(
      "href",
      `/requests/${requestId}`
    );
    expect(requests.propose).toHaveBeenCalledWith(claimDraft, expect.any(String));
    expect(within(item).queryByRole("button", { name: "Claim shift" })).not.toBeInTheDocument();
  });

  it("explains refusals and retries the same proposal with the same idempotency key", async () => {
    const propose = vi
      .fn<ShiftRequestsClient["propose"]>()
      .mockRejectedValueOnce({ status: 409, body: { code: "Shifts:SHIFT_UNAVAILABLE" } })
      .mockRejectedValueOnce({ status: 409, body: { code: "REQUEST_REVIEWER_UNAVAILABLE" } })
      .mockRejectedValueOnce(new ShiftRequestNotSubmitted(requestId, { status: 503 }));
    setup(mockRequestsClient({ propose }));
    const item = cardOf(await screen.findByText("Bar"));
    fireEvent.click(within(item).getByRole("button", { name: "Claim shift" }));
    const send = within(item).getByRole("button", { name: "Send request" });

    fireEvent.click(send);
    expect(await within(item).findByRole("alert")).toHaveTextContent(
      "This shift is no longer available."
    );
    fireEvent.click(send);
    await waitFor(() =>
      expect(within(item).getByRole("alert")).toHaveTextContent("No reviewer is set up")
    );
    fireEvent.click(send);
    await waitFor(() =>
      expect(within(item).getByRole("alert")).toHaveTextContent("saved as a draft but not sent")
    );
    expect(within(item).getByRole("link", { name: "Open request" })).toHaveAttribute(
      "href",
      `/requests/${requestId}`
    );
    const keys = propose.mock.calls.map(([, key]) => key);
    expect(new Set(keys).size).toBe(1);
  });

  it("keeps a failed and then a sent claim across date range changes", async () => {
    const propose = vi
      .fn<ShiftRequestsClient["propose"]>()
      .mockRejectedValueOnce({ status: 503 })
      .mockResolvedValueOnce(submittedRequest(claimDraft));
    // The fixture echoes one range; follow the requested range like the API does.
    const publication = mockPublicationClient();
    const requests = mockRequestsClient({ propose });
    const view = await publication.myShifts({ from: "", to: "" }, new AbortController().signal);
    const open = await requests.openShifts({ from: "", to: "" }, new AbortController().signal);
    render(
      <MyShifts
        client={{ ...publication, myShifts: async (range) => ({ ...view, ...range }) }}
        requests={{ ...requests, openShifts: async (range) => ({ ...open, ...range }) }}
        today="2026-12-07"
      />
    );
    const card = async () => cardOf(await screen.findByText("Bar"));
    const page = async (name: RegExp) => {
      fireEvent.click(screen.getByRole("button", { name }));
      await waitFor(() => expect(screen.queryByText("Bar")).not.toBeInTheDocument());
      return card();
    };

    fireEvent.click(within(await card()).getByRole("button", { name: "Claim shift" }));
    fireEvent.click(within(await card()).getByRole("button", { name: "Send request" }));
    expect(await within(await card()).findByRole("alert")).toBeInTheDocument();

    let item = await page(/Later/);
    expect(within(item).getByRole("alert")).toBeInTheDocument();
    fireEvent.click(within(item).getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(propose).toHaveBeenCalledTimes(2));
    expect(propose.mock.calls[1][1]).toBe(propose.mock.calls[0][1]);

    item = await page(/Earlier/);
    expect(await within(item).findByRole("status")).toHaveTextContent("Request sent");
    expect(within(item).queryByRole("button", { name: "Claim shift" })).not.toBeInTheDocument();
  });

  it("requests an exchange with a colleague for one of the caller's upcoming shifts", async () => {
    const requests = setup(mockRequestsClient());
    const front = cardOf(await screen.findByText("Front desk"));
    fireEvent.click(within(front).getByRole("button", { name: "Request swap" }));
    const dialog = await screen.findByRole("dialog", { name: "Request a swap" });
    await waitFor(() =>
      expect(requests.swapOptions).toHaveBeenCalledWith(
        { periodId, shiftId: myShiftId },
        expect.any(AbortSignal)
      )
    );
    const send = within(dialog).getByRole("button", { name: "Send request" });
    expect(send).toBeDisabled();
    fireEvent.change(await within(dialog).findByLabelText("Colleague"), {
      target: { value: "staff-ben" },
    });
    fireEvent.change(within(dialog).getByLabelText("In return (optional)"), {
      target: { value: benShiftId },
    });
    fireEvent.click(send);
    expect(await within(dialog).findByRole("status")).toHaveTextContent("Request sent");
    expect(requests.propose).toHaveBeenCalledWith(
      {
        kind: "SHIFT_SWAP",
        periodId,
        shiftId: myShiftId,
        publicationVersion: 2,
        policyDocumentId: null,
        counterpartStaffId: "staff-ben",
        counterpartShiftId: benShiftId,
      },
      expect.any(String)
    );
    expect(within(dialog).queryByRole("button", { name: "Send request" })).not.toBeInTheDocument();
  });

  it("hands a shift over without a return shift, in German", async () => {
    const requests = setup(mockRequestsClient(), "de");
    const front = cardOf(await screen.findByText("Front desk"));
    fireEvent.click(within(front).getByRole("button", { name: "Tausch anfragen" }));
    const dialog = await screen.findByRole("dialog", { name: "Schichttausch anfragen" });
    fireEvent.change(await within(dialog).findByLabelText("Kollegin/Kollege"), {
      target: { value: "staff-cara" },
    });
    // Cara has no shift the caller could take, so there is nothing to choose in return.
    expect(within(dialog).queryByLabelText("Im Gegenzug (optional)")).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Anfrage senden" }));
    await waitFor(() =>
      expect(requests.propose).toHaveBeenCalledWith(
        expect.objectContaining({ counterpartStaffId: "staff-cara", counterpartShiftId: null }),
        expect.any(String)
      )
    );
    expect(await within(dialog).findByRole("status")).toHaveTextContent("Anfrage gesendet");
  });

  it("offers no claims or swaps without the Requests client", async () => {
    setup(undefined);
    expect(await screen.findByText("Front desk")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request swap" })).not.toBeInTheDocument();
    expect(screen.queryByText("Open shifts you can take")).not.toBeInTheDocument();
  });
});

describe("Shift requests client", () => {
  it("creates and submits with derived idempotency keys and keeps an unsent draft visible", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce({ ...submittedRequest(claimDraft), status: "DRAFT", version: 1 })
      .mockResolvedValueOnce(submittedRequest(claimDraft))
      .mockResolvedValueOnce({ ...submittedRequest(claimDraft), status: "DRAFT", version: 1 })
      .mockRejectedValueOnce({ status: 409 });
    const client = createShiftRequestsClient({ request }, "workspace-1");

    expect((await client.propose(claimDraft, "key-1")).status).toBe("SUBMITTED");
    expect(request).toHaveBeenNthCalledWith(
      1,
      "/operational-requests",
      expect.objectContaining({ method: "POST", body: JSON.stringify(claimDraft) }),
      expect.objectContaining({ idempotencyKey: "key-1-create" })
    );
    expect(request).toHaveBeenNthCalledWith(
      2,
      `/operational-requests/${requestId}/submit`,
      expect.objectContaining({ body: JSON.stringify({ version: 1 }) }),
      expect.objectContaining({ idempotencyKey: "key-1-submit" })
    );
    await expect(client.propose(claimDraft, "key-2")).rejects.toMatchObject({
      name: "ShiftRequestNotSubmitted",
      requestId,
    });
  });
});
