import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { HelpdeskClient } from "./helpdesk-client";
import { apiError, mockClient, renderHelpdesk, requesterDetail } from "./helpdesk-fixtures";
import { TicketForm } from "./ticket-form";

function setup(client: HelpdeskClient) {
  renderHelpdesk(<TicketForm client={client} scope="scope" />, "/support/new");
}
function fillForm(title = "Laptop will not start") {
  fireEvent.change(screen.getByLabelText("Category"), { target: { value: "HARDWARE" } });
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: title } });
  fireEvent.change(screen.getByLabelText("Description"), {
    target: { value: "It stays black after pressing the power button." },
  });
}
const submitButton = () => screen.getByRole("button", { name: "Submit ticket" });

describe("Ticket form", () => {
  it("stops a pending submission after cancel without uploading or redirecting", async () => {
    let finishSubmit!: (detail: ReturnType<typeof requesterDetail>) => void;
    const submit = vi.fn<HelpdeskClient["submit"]>(
      () =>
        new Promise((resolve) => {
          finishSubmit = resolve;
        })
    );
    const client = mockClient({ submit });
    setup(client);
    fillForm();
    fireEvent.change(screen.getByLabelText("Attachments"), {
      target: { files: [new File(["x"], "screen.png", { type: "image/png" })] },
    });
    fireEvent.click(submitButton());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(submit.mock.calls[0][1]?.aborted).toBe(true);
    await act(async () => finishSubmit(requesterDetail()));
    expect(client.attach).not.toHaveBeenCalled();
    expect(screen.getByText("Navigated away")).toBeInTheDocument();
  });
  it("validates locally before calling the API", () => {
    const client = mockClient();
    setup(client);
    fireEvent.click(submitButton());
    expect(screen.getByText("Choose a category.")).toBeInTheDocument();
    expect(screen.getByText("Enter a title of at least 3 characters.")).toBeInTheDocument();
    expect(screen.getByText("Describe the problem.")).toBeInTheDocument();
    expect(screen.getByLabelText("Title")).toHaveAttribute("aria-invalid", "true");
    expect(client.submit).not.toHaveBeenCalled();
  });

  it("reuses the idempotency key when the same form is retried", async () => {
    const submit = vi
      .fn<HelpdeskClient["submit"]>()
      .mockRejectedValueOnce(apiError(500))
      .mockRejectedValueOnce(apiError(503))
      .mockResolvedValueOnce(requesterDetail());
    setup(mockClient({ submit }));
    fillForm();
    fireEvent.click(submitButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("Your input is kept");
    expect(screen.getByLabelText("Title")).toHaveValue("Laptop will not start");

    // A changed form is a different submission and gets its own key.
    fillForm("Laptop battery swollen");
    fireEvent.click(submitButton());
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(submitButton()).toBeEnabled());

    fillForm();
    fireEvent.click(submitButton());
    expect(await screen.findByText("Navigated away")).toBeInTheDocument();
    const [first, changed, retry] = submit.mock.calls.map(([body]) => body);
    expect(first.idempotencyKey).toMatch(/^[\w-]{8,160}$/);
    expect(retry.idempotencyKey).toBe(first.idempotencyKey);
    expect(changed.idempotencyKey).not.toBe(first.idempotencyKey);
    expect(retry).toMatchObject({
      category: "HARDWARE",
      title: "Laptop will not start",
      description: "It stays black after pressing the power button.",
    });
  });

  it("uploads images to the created ticket and keeps the ticket when one fails", async () => {
    const submit = vi.fn<HelpdeskClient["submit"]>(async () => requesterDetail());
    const attach = vi
      .fn<HelpdeskClient["attach"]>()
      .mockResolvedValueOnce(requesterDetail())
      .mockRejectedValueOnce(apiError(503));
    setup(mockClient({ submit, attach }));
    fillForm();
    const files = [
      new File(["x"], "screen.png", { type: "image/png" }),
      new File(["y"], "photo.jpg", { type: "image/jpeg" }),
      new File(["x"], "notes.txt", { type: "text/plain" }),
    ];
    fireEvent.change(screen.getByLabelText("Attachments"), { target: { files } });
    expect(await screen.findByText(/Some files were not added/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove screen.png" })).toBeInTheDocument();
    expect(attach).not.toHaveBeenCalled();
    fireEvent.click(submitButton());
    expect(await screen.findByText("Navigated away")).toBeInTheDocument();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0][0]).not.toHaveProperty("attachments");
    expect(attach).toHaveBeenCalledTimes(2);
    expect(attach.mock.calls[0]).toEqual([
      requesterDetail().ticket.id,
      {
        name: "screen.png",
        mediaType: "image/png",
        base64: "eA==",
        idempotencyKey: expect.stringMatching(/^[\w-]{8,160}$/),
      },
      expect.any(AbortSignal),
    ]);
  });
});
