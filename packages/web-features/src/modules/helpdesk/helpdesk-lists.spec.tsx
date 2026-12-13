import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { HelpdeskClient } from "./helpdesk-client";
import {
  agentDetail,
  apiError,
  listItem,
  mockClient,
  renderHelpdesk,
  ticketId,
  ticketList,
} from "./helpdesk-fixtures";
import { MyTickets } from "./my-tickets";
import { SupportQueue } from "./support-queue";
import { SupportReportView } from "./support-report";

describe("My tickets", () => {
  it("lists own tickets without queue columns and requests open tickets first", async () => {
    const list = vi.fn<HelpdeskClient["list"]>(async () => ticketList());
    renderHelpdesk(<MyTickets client={mockClient({ list })} scope="scope" />);
    expect(await screen.findByRole("link", { name: "Cannot sign in to the VPN" })).toHaveAttribute(
      "href",
      `/support/tickets/${ticketId}`
    );
    expect(list.mock.calls[0][0]).toEqual({ view: "mine", page: 1, open: true });
    expect(screen.getByRole("link", { name: "New ticket" })).toHaveAttribute(
      "href",
      "/support/new"
    );
    expect(screen.queryByRole("link", { name: "Support queue" })).not.toBeInTheDocument();
    const headers = screen.getAllByRole("columnheader").map((cell) => cell.textContent);
    expect(headers).toEqual(["Reference", "Title", "Category", "Status", "Updated"]);

    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "closed" } });
    await waitFor(() =>
      expect(list.mock.calls.at(-1)?.[0]).toEqual({ view: "mine", page: 1, open: false })
    );
  });

  it("hides submission without permission, links agents to the queue and shows empty state", async () => {
    const list = vi.fn(async () =>
      ticketList({ items: [], total: 0, canSubmit: false, canManage: true })
    );
    renderHelpdesk(<MyTickets client={mockClient({ list })} scope="scope" />);
    expect(await screen.findByRole("heading", { name: "No tickets here" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "New ticket" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Support queue" })).toHaveAttribute(
      "href",
      "/support/queue"
    );
  });

  it("shows denied, and retries after a load failure", async () => {
    const list = vi
      .fn<HelpdeskClient["list"]>()
      .mockRejectedValueOnce(apiError(500))
      .mockRejectedValueOnce(apiError(403));
    renderHelpdesk(<MyTickets client={mockClient({ list })} scope="scope" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading support tickets…");
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByText(/do not have access/)).toHaveAttribute("role", "alert");
  });

  it.each([
    ["de", "Meine Tickets"],
    ["vi", "Yêu cầu của tôi"],
  ])("renders copy in %s", async (locale, title) => {
    renderHelpdesk(<MyTickets client={mockClient()} scope="scope" locale={locale} />);
    expect(await screen.findByRole("heading", { level: 1, name: title })).toBeInTheDocument();
  });
});

describe("Support queue", () => {
  it("shows queue columns and sends the chosen filters", async () => {
    const item = listItem(agentDetail());
    const list = vi.fn<HelpdeskClient["list"]>(async () =>
      ticketList({ items: [item], canManage: true })
    );
    renderHelpdesk(<SupportQueue client={mockClient({ list })} scope="scope" />);
    await screen.findByRole("link", { name: /VPN/ });
    const row = within(screen.getAllByRole("row")[1]);
    expect(row.getByText("Medium")).toBeInTheDocument();
    expect(row.getByText("Unassigned")).toBeInTheDocument();
    expect(row.getByText("Awaiting response")).toBeInTheDocument();
    expect(list.mock.calls[0][0]).toEqual({ view: "queue", page: 1, open: true });
    expect(screen.getByRole("link", { name: "Report and settings" })).toHaveAttribute(
      "href",
      "/support/report"
    );

    fireEvent.change(screen.getByLabelText("Assignee"), { target: { value: "unassigned" } });
    fireEvent.change(screen.getByLabelText("Priority"), { target: { value: "URGENT" } });
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "NETWORK" } });
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "all" } });
    fireEvent.click(screen.getByLabelText("Overdue only"));
    fireEvent.change(screen.getByLabelText("Search title and description"), {
      target: { value: " vpn " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() =>
      expect(list.mock.calls.at(-1)?.[0]).toEqual({
        view: "queue",
        page: 1,
        category: "NETWORK",
        priority: "URGENT",
        assignee: "unassigned",
        overdue: true,
        q: "vpn",
      })
    );
  });
});

describe("Support report", () => {
  it("defaults to the last 30 days, explains the figures and saves the target", async () => {
    const saveSettings = vi.fn<HelpdeskClient["saveSettings"]>(async (settings) => settings);
    const client = mockClient({ saveSettings });
    renderHelpdesk(
      <SupportReportView client={client} scope="scope" today={new Date(2026, 11, 12, 10)} />
    );
    expect(await screen.findByText("Answered within target")).toBeInTheDocument();
    expect(client.report).toHaveBeenCalledWith("2026-11-13", "2026-12-12", expect.anything());
    expect(screen.getByRole("note")).toHaveTextContent("not individual performance scores");
    expect(screen.getByRole("note")).toHaveTextContent("not a contractual guarantee");
    expect(screen.getByText("1 h 35 min")).toBeInTheDocument();
    expect(screen.getByText("Tickets submitted in the period.")).toBeInTheDocument();

    const hours = await screen.findByLabelText("Hours to first response");
    expect(hours).toHaveValue(24);
    expect(screen.getByText(/submitted or reopened after you save/)).toBeInTheDocument();
    fireEvent.change(hours, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert")).toHaveTextContent("between 1 and 720");
    fireEvent.change(hours, { target: { value: "8" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveSettings).toHaveBeenCalledWith({ responseTargetHours: 8 }));
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
  });
});
