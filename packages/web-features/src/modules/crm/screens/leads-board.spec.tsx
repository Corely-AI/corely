import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LeadDto } from "@corely/contracts";
import LeadsPage from "./LeadsPage";
import { followUpState, LeadBoardFollowUps } from "../components/lead-board-follow-ups";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  update: vi.fn(),
  signals: vi.fn(),
  createActivity: vi.fn(),
  activityManage: false,
  manage: true,
  activityRead: false,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }),
}));
vi.mock("@corely/web-shared/shared/i18n/ui-copy", () => ({
  useUiCopy: () => (key: string) => key,
}));
vi.mock("@corely/web-shared/lib/crm-api", () => ({
  crmApi: {
    listLeads: mocks.list,
    updateLeadStatus: mocks.update,
    getLeadBoardSignals: mocks.signals,
    createActivity: mocks.createActivity,
  },
}));
vi.mock("@corely/web-shared/shared/lib/permissions", () => ({
  useEffectivePermissions: () => ({ data: { permissions: ["crm.activities.manage"] } }),
  hasPermission: (permissions: string[] | undefined, permission: string) =>
    permissions?.includes(permission) ?? false,
}));
vi.mock("../hooks/use-crm-favorites", () => ({
  useCrmSearchScope: () => ({
    key: (...parts: unknown[]) => ["test-workspace", ...parts],
    permissions: {
      data: {
        permissions: [
          "crm.deals.read",
          ...(mocks.manage ? ["crm.deals.manage"] : []),
          ...(mocks.activityManage ? ["crm.activities.manage"] : []),
          ...(mocks.activityRead ? ["crm.activities.read", "crm.mail.read"] : []),
        ],
      },
    },
  }),
}));
vi.mock("../hooks/use-crm-identities", () => ({
  useCrmIdentityContext: () => ({ key: (...parts: unknown[]) => ["test-identity", ...parts] }),
}));
vi.mock("../components/crm-export-dialog", () => ({ CrmExportDialog: () => null }));
vi.mock("../components/LeadCard", () => ({
  LeadCard: ({ lead }: { lead: LeadDto }) => <p>{lead.title}</p>,
}));
vi.mock("../components/crm-import-ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../components/crm-import-ui")>()),
  ImportError: () => <p role="alert">Status update failed</p>,
  ImportSelect: ({
    id,
    label,
    value,
    options,
    onChange,
  }: {
    id: string;
    label: string;
    value: string;
    options: { value: string; label: string }[];
    onChange: (value: string) => void;
  }) => (
    <label htmlFor={id}>
      {label}
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  ),
}));

function lead(id: string, title: string, status: LeadDto["status"]): LeadDto {
  return {
    id,
    title,
    status,
    tenantId: "tenant",
    personId: "person",
    source: "MANUAL",
    firstName: null,
    lastName: null,
    companyName: null,
    email: null,
    phone: null,
    ownerUserId: null,
    convertedDealId: null,
    convertedPartyId: null,
    lastRepliedAt: null,
    notes: null,
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
  };
}

function LocationControls() {
  const { search } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output>{search}</output>
      <button onClick={() => navigate(-1)}>Browser back</button>
    </>
  );
}

function renderPage(path = "/crm/leads?view=board") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <LocationControls />
        <LeadsPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...page, client };
}

const column = (status: string) => within(screen.getByTestId(`crm-lead-board-column-${status}`));

describe("Leads board", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.manage = true;
    mocks.activityRead = false;
    mocks.activityManage = false;
    const records = [
      lead("a", "Website enquiry", "NEW"),
      lead("b", "Renewal enquiry", "CONTACTED"),
      lead("c", "Existing conversion", "CONVERTED"),
      lead("d", "Closed enquiry", "DISQUALIFIED"),
    ];
    mocks.list.mockResolvedValue(records);
  });

  it("keeps the call draft through a column move and reuses a failed request key after reopening", async () => {
    mocks.activityManage = true;
    mocks.createActivity
      .mockRejectedValueOnce(new Error("Response lost"))
      .mockResolvedValueOnce({});
    const { client } = renderPage();
    const card = await screen.findByTestId("crm-lead-board-card-a");
    fireEvent.click(within(card).getByRole("button", { name: "ui.crm-lead-board.logCall" }));
    const notes = () => screen.getByRole("textbox", { name: "ui.crm-lead-board.callNotes" });
    fireEvent.change(notes(), { target: { value: "Synthetic call note  " } });
    act(() => {
      client.setQueryData(
        ["test-workspace", "leads", undefined],
        [lead("a", "Website enquiry", "CONTACTED")]
      );
    });
    expect(notes()).toHaveValue("Synthetic call note  ");
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    await within(screen.getByRole("dialog")).findByRole("alert");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(
      within(await screen.findByTestId("crm-lead-board-card-a")).getByRole("button", {
        name: "ui.crm-lead-board.logCall",
      })
    );
    fireEvent.change(notes(), { target: { value: "Synthetic call note" } });
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() => expect(mocks.createActivity).toHaveBeenCalledTimes(2));
    expect(mocks.createActivity.mock.calls[0][0]).toMatchObject({ leadId: "a", type: "CALL" });
    expect(mocks.createActivity.mock.calls[1][0]).toEqual(mocks.createActivity.mock.calls[0][0]);
  });

  it("keeps inquiries separate, hides closed leads and restores the board on browser back", async () => {
    renderPage();
    await screen.findByText("Website enquiry");
    expect(column("NEW").getByText("Website enquiry")).toBeInTheDocument();
    expect(column("CONTACTED").getByText("Renewal enquiry")).toBeInTheDocument();
    expect(screen.queryByText("Existing conversion")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "ui.crm-lead-board.showClosed" }));
    expect(column("DISQUALIFIED").getByText("Closed enquiry")).toBeInTheDocument();
    expect(column("CONVERTED").getByText("Existing conversion")).toBeInTheDocument();
    expect(column("CONVERTED").queryByRole("combobox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "ui.crm-dealspage.list" }));
    expect(await screen.findByTestId("crm-leads-list")).toBeInTheDocument();
    expect(screen.getByText("?view=list&closed=1")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Browser back"));
    expect(column("CONVERTED").getByText("Existing conversion")).toBeInTheDocument();
  });

  it("combines owner and awaiting-reply filters across board columns", async () => {
    mocks.activityRead = true;
    const at = "2026-12-01T10:00:00Z";
    mocks.list.mockResolvedValue([
      { ...lead("a", "Website enquiry", "NEW"), ownerUserId: "owner-a" },
      { ...lead("b", "Unconfirmed enquiry", "NEW"), ownerUserId: "owner-a" },
      { ...lead("c", "Renewal enquiry", "CONTACTED"), ownerUserId: "owner-c" },
    ]);
    mocks.signals.mockResolvedValue({
      canReadFollowUps: true,
      followUps: [],
      outreach: [
        { leadId: "a", kind: "contact", at, awaitingReply: true },
        { leadId: "b", kind: "contact", at, awaitingReply: false },
        { leadId: "c", kind: "contact", at, awaitingReply: true },
      ],
    });
    renderPage("/crm/leads?view=board&owner=owner-a&waiting=1");
    expect(await screen.findByText("Website enquiry")).toBeInTheDocument();
    expect(column("NEW").getAllByRole("link")).toHaveLength(1);
    expect(column("CONTACTED").queryByRole("link")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "ui.crm-lead-board.clear" }));
    expect(column("NEW").getAllByRole("link")).toHaveLength(2);
    expect(column("CONTACTED").getByRole("link")).toHaveTextContent("Renewal enquiry");
  });

  it("moves only the selected inquiry, and sends the expected current status", async () => {
    mocks.update.mockImplementation(async () => {
      mocks.list.mockResolvedValue([
        lead("a", "Website enquiry", "QUALIFIED"),
        lead("b", "Renewal enquiry", "CONTACTED"),
      ]);
      return { status: "QUALIFIED" };
    });
    renderPage();
    await screen.findByText("Website enquiry");
    fireEvent.change(column("NEW").getByRole("combobox"), { target: { value: "QUALIFIED" } });
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith("a", { expectedStatus: "NEW", status: "QUALIFIED" })
    );
    await waitFor(() =>
      expect(column("QUALIFIED").getByText("Website enquiry")).toBeInTheDocument()
    );
    expect(column("CONTACTED").getByText("Renewal enquiry")).toBeInTheDocument();
  });

  it("reconciles an optimistic move with a concurrent provider status change", async () => {
    mocks.update.mockImplementation(async () => {
      mocks.list.mockResolvedValue([lead("a", "Website enquiry", "CONTACTED")]);
      throw new Error("Status changed");
    });
    renderPage();
    await screen.findByText("Website enquiry");
    fireEvent.change(column("NEW").getByRole("combobox"), { target: { value: "QUALIFIED" } });
    await waitFor(() =>
      expect(column("CONTACTED").getByText("Website enquiry")).toBeInTheDocument()
    );
    expect(column("QUALIFIED").queryByText("Website enquiry")).toBeNull();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("uses server status when a bookmarked board reloads after outreach", async () => {
    const first = renderPage();
    await screen.findByText("Website enquiry");
    expect(column("NEW").getByText("Website enquiry")).toBeInTheDocument();
    first.unmount();

    mocks.list.mockResolvedValue([
      lead("a", "Website enquiry", "CONTACTED"),
      lead("b", "Renewal enquiry", "CONNECTED"),
    ]);
    renderPage();
    await screen.findByText("Website enquiry");
    expect(column("CONTACTED").getByText("Website enquiry")).toBeInTheDocument();
    expect(column("CONNECTED").getByText("Renewal enquiry")).toBeInTheDocument();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("keeps read-only cards navigable without movement controls", async () => {
    mocks.manage = false;
    renderPage();
    const card = await screen.findByTestId("crm-lead-board-card-a");
    expect(within(card).getByRole("link")).toHaveAttribute("href", "/crm/leads/a?view=board");
    expect(within(card).queryByRole("combobox")).toBeNull();
    expect(within(card).queryByRole("button")).toBeNull();
  });
});

it("moves a lead into Overdue when its deadline passes with unchanged signals", () => {
  vi.useFakeTimers();
  const start = new Date(2026, 11, 22, 12, 0);
  vi.setSystemTime(start);
  const board = render(
    <MemoryRouter>
      <LeadBoardFollowUps
        leads={[lead("a", "Website enquiry", "NEW")]}
        signals={{
          canReadFollowUps: true,
          followUps: [{ leadId: "a", dueAt: new Date(start.getTime() + 1000).toISOString() }],
          outreach: [],
        }}
        signalsState="ready"
        canReadMail
        retrySignals={vi.fn()}
        ownerNames={new Map()}
        params={new URLSearchParams("overdue=1")}
        updateFilters={vi.fn()}
        showClosed={false}
        canMove={false}
        onMove={vi.fn()}
        search=""
      />
    </MemoryRouter>
  );
  try {
    expect(column("NEW").queryByRole("link")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1001);
    });
    expect(column("NEW").getByRole("link")).toHaveTextContent("Website enquiry");
  } finally {
    board.unmount();
    vi.useRealTimers();
  }
});

it("distinguishes overdue, today and tomorrow using the viewer's local day", () => {
  const now = new Date(2026, 11, 22, 23, 45);
  expect(followUpState(new Date(2026, 11, 22, 23, 30).toISOString(), now)).toBe("overdue");
  expect(followUpState(new Date(2026, 11, 22, 23, 59).toISOString(), now)).toBe("today");
  expect(followUpState(new Date(2026, 11, 23, 0, 0).toISOString(), now)).toBe("scheduled");
  expect(followUpState(null, now)).toBe("unscheduled");
});
