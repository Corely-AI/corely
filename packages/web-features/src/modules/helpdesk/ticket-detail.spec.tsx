import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { HelpdeskClient } from "./helpdesk-client";
import {
  agentDetail,
  agentQueue,
  apiError,
  message,
  mockClient,
  renderHelpdesk,
  requesterDetail,
  ticketId,
} from "./helpdesk-fixtures";
import { TicketDetail } from "./ticket-detail";

const members = async () => [
  { userId: "user-agent", name: "Ada Agent" },
  { userId: "user-other", name: "Omar Other" },
];

function setup(client: HelpdeskClient, locale = "en") {
  renderHelpdesk(
    <TicketDetail
      client={client}
      scope="scope"
      ticketId={ticketId}
      locale={locale}
      currentUserId="user-agent"
      loadMembers={members}
    />
  );
}
const agentClient = (overrides: Partial<HelpdeskClient> = {}) =>
  mockClient({ detail: vi.fn(async () => agentDetail()), ...overrides });
const composer = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: /reply|note/i });

describe("Ticket images", () => {
  it("lets the requester add an image and opens one through the API link", async () => {
    const attachments = [{ id: "image-1", mimeType: "image/png", sizeBytes: 3 }];
    const detail = vi
      .fn<HelpdeskClient["detail"]>()
      .mockResolvedValueOnce(requesterDetail({ canAttach: true }))
      .mockResolvedValue(requesterDetail({ canAttach: true, attachments }));
    const client = mockClient({ detail });
    const tab = { opener: {}, location: { href: "" }, close: vi.fn() };
    const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    setup(client);
    const file = new File(["x"], "screen.png", { type: "image/png" });
    fireEvent.change(await screen.findByLabelText("Add images"), { target: { files: [file] } });
    fireEvent.click(await screen.findByRole("button", { name: "Image 1" }));
    await waitFor(() => expect(tab.location.href).toBe("https://files.invalid/image"));
    expect(client.attach).toHaveBeenCalledTimes(1);
    expect(client.attachmentUrl).toHaveBeenCalledWith(ticketId, "image-1");
    open.mockRestore();
  });

  it("reports an image that could not be uploaded", async () => {
    const client = mockClient({
      detail: vi.fn(async () => requesterDetail({ canAttach: true })),
      attach: vi.fn(async () => {
        throw apiError(503);
      }),
    });
    setup(client);
    const file = new File(["x"], "screen.png", { type: "image/png" });
    fireEvent.change(await screen.findByLabelText("Add images"), { target: { files: [file] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be uploaded");
  });
});

describe("Ticket detail for the requester", () => {
  it("never renders internal notes, queue fields or agent tools", async () => {
    const leaked = requesterDetail({
      canReopen: true,
      messages: [message(), message({ id: "leak", visibility: "INTERNAL", body: "Secret note" })],
    });
    const client = mockClient({ detail: vi.fn(async () => leaked) });
    setup(client);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Cannot sign in to the VPN" })
    ).toBeInTheDocument();
    expect(screen.getByText("Have you tried the reset link?")).toBeInTheDocument();
    expect(screen.getByText("In progress")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Your reply" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reopen" })).toBeInTheDocument();

    expect(screen.queryByText("Secret note")).not.toBeInTheDocument();
    expect(screen.queryByText(/internal note/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/not visible to the requester/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    for (const name of ["Queue details", "Draft from Knowledge", "Linked records", "History"]) {
      expect(screen.queryByRole("heading", { name })).not.toBeInTheDocument();
    }
    for (const label of ["Priority", "Assign to a member", "Record ID"]) {
      expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
    }
    expect(screen.queryByText(/response target|assignee|unassigned/i)).not.toBeInTheDocument();
    expect(client.draft).not.toHaveBeenCalled();
  });

  it("sends a plain reply and reopens through the status command", async () => {
    const postMessage = vi.fn<HelpdeskClient["postMessage"]>(async () =>
      requesterDetail({ canReopen: true })
    );
    const command = vi.fn<HelpdeskClient["command"]>(async () =>
      requesterDetail({ canReopen: false })
    );
    setup(
      mockClient({
        detail: vi.fn(async () => requesterDetail({ canReopen: true })),
        postMessage,
        command,
      })
    );
    fireEvent.change(await screen.findByRole("textbox", { name: "Your reply" }), {
      target: { value: "Still broken" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send reply" }));
    await waitFor(() => expect(postMessage).toHaveBeenCalledTimes(1));
    const [, sent] = postMessage.mock.calls[0];
    expect(sent).toMatchObject({ visibility: "REPLY", body: "Still broken" });
    expect(sent).not.toHaveProperty("draftOutcome");

    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    await waitFor(() =>
      expect(command).toHaveBeenCalledWith(ticketId, {
        action: "status",
        version: 3,
        status: "REOPENED",
      })
    );
  });

  it("hides the reply box when the ticket is not open for replies", async () => {
    setup(mockClient({ detail: vi.fn(async () => requesterDetail({ canReply: false })) }));
    expect(await screen.findByText("This ticket is not open for replies.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("shows not-found without a retry and a retryable load failure", async () => {
    const detail = vi
      .fn<HelpdeskClient["detail"]>()
      .mockRejectedValueOnce(apiError(500))
      .mockRejectedValueOnce(apiError(404));
    setup(mockClient({ detail }));
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByText(/does not exist or you cannot open it/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });
});

describe("Ticket detail for a support agent", () => {
  it("keeps a note typed while the previous one is being saved as a note", async () => {
    let finish = (_detail: ReturnType<typeof agentDetail>) => {};
    const postMessage = vi.fn<HelpdeskClient["postMessage"]>(
      () => new Promise((resolve) => (finish = resolve))
    );
    setup(agentClient({ postMessage }));
    fireEvent.click(await screen.findByLabelText(/^Internal note \(not visible/));
    fireEvent.change(composer(), { target: { value: "First note" } });
    fireEvent.click(screen.getByRole("button", { name: "Save internal note" }));
    await waitFor(() => expect(postMessage).toHaveBeenCalledTimes(1));
    fireEvent.change(composer(), { target: { value: "Second private note" } });
    finish(agentDetail());
    expect(await screen.findByText("Internal note saved.")).toBeInTheDocument();
    expect(composer()).toHaveValue("Second private note");
    expect(screen.getByRole("button", { name: "Save internal note" })).toBeEnabled();
  });

  it("defaults the composer to a requester reply and labels internal notes", async () => {
    const postMessage = vi.fn<HelpdeskClient["postMessage"]>(async () => agentDetail());
    setup(agentClient({ postMessage }));
    const reply = await screen.findByRole("radio", { name: "Reply to requester" });
    expect(reply).toBeChecked();
    expect(screen.getByRole("textbox", { name: "Reply to requester" })).toBeInTheDocument();

    const notes = screen.getAllByRole("listitem").filter((item) => item.dataset.visibility);
    expect(notes.map((item) => item.dataset.visibility)).toEqual(["REPLY", "INTERNAL"]);
    expect(within(notes[1]).getByText(/not visible to the requester/)).toBeInTheDocument();
    expect(within(notes[0]).getByText("Visible to the requester")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: /Internal note/ }));
    const note = screen.getByRole("textbox", {
      name: "Internal note — not visible to the requester",
    });
    fireEvent.change(note, { target: { value: "Checked the directory" } });
    fireEvent.click(screen.getByRole("button", { name: "Save internal note" }));
    await waitFor(() => expect(postMessage).toHaveBeenCalledTimes(1));
    expect(postMessage.mock.calls[0][1]).toMatchObject({
      visibility: "INTERNAL",
      body: "Checked the directory",
    });
    // After a note the composer returns to the safe default.
    await waitFor(() =>
      expect(screen.getByRole("radio", { name: "Reply to requester" })).toBeChecked()
    );
  });

  it("offers only valid next statuses and shows the response target", async () => {
    setup(agentClient());
    const group = await screen.findByRole("group", { name: "Change status" });
    expect(
      within(group)
        .getAllByRole("button")
        .map((button) => button.textContent)
    ).toEqual(["Set to Waiting", "Set to Resolved"]);
    expect(screen.getByText("Awaiting response")).toBeInTheDocument();
    expect(screen.getByText(/^Due .*2026/)).toBeInTheDocument();
    expect(screen.getByText("Unavailable")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove Task task-9" })).toBeInTheDocument();
  });

  it("inserts a draft without posting and reports it as USED when sent unchanged", async () => {
    const postMessage = vi.fn<HelpdeskClient["postMessage"]>(async () => agentDetail());
    const client = agentClient({ postMessage });
    setup(client);
    fireEvent.click(await screen.findByRole("button", { name: "Draft from Knowledge" }));
    expect(await screen.findByRole("link", { name: "VPN password reset" })).toHaveAttribute(
      "href",
      "/knowledge/published/7b0c3c64-6f0e-4a55-9a53-1f6f0a1c2d3e"
    );
    expect(screen.getByText("Network")).toBeInTheDocument();
    expect(screen.getByText(/ticket category was not changed/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Insert draft into reply" }));
    expect(composer().value).toBe(
      "According to our published procedure “VPN password reset”: “Reset the VPN password in the self-service portal.”"
    );
    expect(screen.getByText(/nothing has been sent/)).toBeInTheDocument();
    expect(postMessage).not.toHaveBeenCalled();
    expect(client.command).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Send reply" }));
    await waitFor(() => expect(postMessage).toHaveBeenCalledTimes(1));
    expect(postMessage.mock.calls[0][1]).toMatchObject({
      visibility: "REPLY",
      draftOutcome: "USED",
      draftSources: [{ id: "7b0c3c64-6f0e-4a55-9a53-1f6f0a1c2d3e", version: 2 }],
    });
  });

  it("keeps existing reply text when a Knowledge draft exceeds the message limit", async () => {
    setup(agentClient());
    fireEvent.click(await screen.findByRole("button", { name: "Draft from Knowledge" }));
    const existing = "a".repeat(3999);
    fireEvent.change(composer(), { target: { value: existing } });
    fireEvent.click(await screen.findByRole("button", { name: "Insert draft into reply" }));
    expect(composer().value).toBe(existing);
    expect(screen.getByText(/The draft does not fit/)).toBeInTheDocument();
  });

  it("reports an edited draft as EDITED and drops the marker for typed-only text", async () => {
    const postMessage = vi.fn<HelpdeskClient["postMessage"]>(async () => agentDetail());
    setup(agentClient({ postMessage }));
    fireEvent.click(await screen.findByRole("button", { name: "Draft from Knowledge" }));
    fireEvent.click(await screen.findByRole("button", { name: "Insert draft into reply" }));
    fireEvent.change(composer(), { target: { value: `${composer().value} Thanks!` } });
    fireEvent.click(screen.getByRole("button", { name: "Send reply" }));
    await waitFor(() => expect(postMessage).toHaveBeenCalledTimes(1));
    expect(postMessage.mock.calls[0][1].draftOutcome).toBe("EDITED");

    await waitFor(() => expect(composer().value).toBe(""));
    fireEvent.change(composer(), { target: { value: "Typed by hand" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reply" }));
    await waitFor(() => expect(postMessage).toHaveBeenCalledTimes(2));
    expect(postMessage.mock.calls[1][1]).not.toHaveProperty("draftOutcome");
  });

  it.each([
    ["insufficient", /A person needs to reply/],
    ["unavailable", /assistant is unavailable/],
    ["source-changed", /Try again/],
  ] as const)("explains a %s draft result and inserts nothing", async (status, text) => {
    setup(agentClient({ draft: vi.fn(async () => ({ status })) }));
    fireEvent.click(await screen.findByRole("button", { name: "Draft from Knowledge" }));
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Insert draft into reply" })
    ).not.toBeInTheDocument();
    expect(composer().value).toBe("");
  });

  it("keeps typed text and reloads the ticket on a stale version", async () => {
    const detail = vi
      .fn<HelpdeskClient["detail"]>()
      .mockResolvedValueOnce(agentDetail())
      .mockResolvedValue(
        agentDetail({ ticket: { ...agentDetail().ticket, status: "WAITING", version: 4 } })
      );
    const command = vi
      .fn<HelpdeskClient["command"]>()
      .mockRejectedValue(apiError(409, "Helpdesk:STALE_VERSION"));
    setup(agentClient({ detail, command }));
    await screen.findByRole("radio", { name: "Reply to requester" });
    fireEvent.change(composer(), { target: { value: "Half-written answer" } });
    fireEvent.click(screen.getByRole("button", { name: "Set to Resolved" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("your typed text is kept");
    await waitFor(() => expect(detail).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("button", { name: "Set to In progress" })).toBeInTheDocument();
    expect(composer().value).toBe("Half-written answer");
    expect(command).toHaveBeenCalledWith(ticketId, {
      action: "status",
      version: 3,
      status: "RESOLVED",
    });
  });

  it("assigns to me, to a member and explains a refused assignee inline", async () => {
    const command = vi
      .fn<HelpdeskClient["command"]>()
      .mockRejectedValueOnce(apiError(400))
      .mockResolvedValue(
        agentDetail({
          ticket: {
            ...agentDetail().ticket,
            version: 4,
            queue: { ...agentQueue, assigneeUserId: "user-agent" },
          },
        })
      );
    setup(agentClient({ command }));
    fireEvent.change(await screen.findByLabelText("Assign to a member"), {
      target: { value: "user-other" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Assign" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This person cannot work the support queue"
    );
    expect(command).toHaveBeenLastCalledWith(ticketId, {
      action: "assign",
      version: 3,
      assigneeUserId: "user-other",
    });

    fireEvent.click(screen.getByRole("button", { name: "Assign to me" }));
    await waitFor(() => expect(screen.getByTestId("support-assignee")).toHaveTextContent("You"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Unassign" }));
    await waitFor(() =>
      expect(command).toHaveBeenLastCalledWith(ticketId, {
        action: "assign",
        version: 4,
        assigneeUserId: null,
      })
    );
  });
});
