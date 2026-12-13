import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, type RenderResult } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { vi } from "vitest";
import type {
  SupportTicketListItem,
  SupportReplyDraft,
  SupportReport,
  SupportTicketDetail,
  SupportTicketList,
  SupportTicketMessage,
} from "@corely/contracts";
import type { HelpdeskClient } from "./helpdesk-client";

export const ticketId = "ticket-1";
const instant = "2026-12-10T09:00:00.000Z";

export function message(overrides: Partial<SupportTicketMessage> = {}): SupportTicketMessage {
  return {
    id: "message-1",
    visibility: "REPLY",
    body: "Have you tried the reset link?",
    author: "SUPPORT",
    mine: false,
    createdAt: instant,
    ...overrides,
  };
}

/** What a requester receives: no queue fields, replies only, empty history and links. */
export function requesterDetail(overrides: Partial<SupportTicketDetail> = {}): SupportTicketDetail {
  return {
    ticket: {
      id: ticketId,
      reference: "SUP-1A2B3C",
      category: "ACCESS",
      title: "Cannot sign in to the VPN",
      status: "IN_PROGRESS",
      version: 3,
      createdAt: instant,
      updatedAt: instant,
      resolvedAt: null,
      description: "The VPN client rejects my password since Monday.",
    },
    viewer: "REQUESTER",
    canReply: true,
    canReopen: false,
    messages: [message()],
    attachments: [],
    canAttach: false,
    history: [],
    links: [],
    ...overrides,
  };
}

/** Queue-only fields an agent receives. */
export const agentQueue: NonNullable<SupportTicketListItem["queue"]> = {
  priority: "MEDIUM",
  requesterUserId: "user-requester",
  assigneeUserId: null,
  responseTarget: {
    startedAt: instant,
    dueAt: "2026-12-11T09:00:00.000Z",
    respondedAt: null,
    state: "PENDING",
  },
};

export function agentDetail(overrides: Partial<SupportTicketDetail> = {}): SupportTicketDetail {
  const base = requesterDetail();
  return {
    ...base,
    ticket: {
      ...base.ticket,
      queue: agentQueue,
    },
    viewer: "SUPPORT",
    messages: [
      message(),
      message({
        id: "message-2",
        visibility: "INTERNAL",
        body: "Account is locked in the directory.",
        authorUserId: "user-agent",
      }),
    ],
    history: [
      { id: "history-1", type: "CREATED", actorUserId: "user-requester", createdAt: instant },
    ],
    links: [
      { kind: "task", id: "task-9", status: "available" },
      { kind: "request", status: "unavailable" },
    ],
    ...overrides,
  };
}

export const drafted: SupportReplyDraft = {
  status: "drafted",
  checkedAt: instant,
  suggestedCategory: "NETWORK",
  citations: [
    {
      id: "7b0c3c64-6f0e-4a55-9a53-1f6f0a1c2d3e",
      title: "VPN password reset",
      reviewDate: "2027-01-31",
      version: 2,
      reviewOverdue: false,
      quote: "Reset the VPN password in the self-service portal.",
      publishedAt: instant,
    },
  ],
};

/** A list row: the detail ticket without its description. */
export function listItem(detail: SupportTicketDetail): SupportTicketListItem {
  const item: SupportTicketListItem & { description?: string } = { ...detail.ticket };
  delete item.description;
  return item;
}

export function ticketList(overrides: Partial<SupportTicketList> = {}): SupportTicketList {
  const item = listItem(requesterDetail());
  return {
    items: [item],
    total: 1,
    page: 1,
    pageSize: 20,
    canSubmit: true,
    canManage: false,
    ...overrides,
  };
}

export const report: SupportReport = {
  from: "2026-11-13",
  to: "2026-12-12",
  generatedAt: instant,
  responseTargetHours: 24,
  opened: 12,
  openedByCategory: { ACCESS: 5, HARDWARE: 3, SOFTWARE: 2, NETWORK: 1, OTHER: 1 },
  resolved: 9,
  respondedWithinTarget: 8,
  respondedAfterTarget: 2,
  awaitingWithinTarget: 1,
  awaitingOverdue: 1,
  medianFirstResponseMinutes: 95,
  openNow: 4,
  overdueNow: 1,
  unassignedNow: 2,
};

export function mockClient(overrides: Partial<HelpdeskClient> = {}): HelpdeskClient {
  return {
    list: vi.fn(async () => ticketList()),
    submit: vi.fn(async () => requesterDetail()),
    detail: vi.fn(async () => requesterDetail()),
    command: vi.fn(async () => agentDetail()),
    postMessage: vi.fn(async () => agentDetail()),
    attach: vi.fn(async () => requesterDetail()),
    attachmentUrl: vi.fn(async () => "https://files.invalid/image"),
    addLink: vi.fn(async () => agentDetail()),
    removeLink: vi.fn(async () => agentDetail()),
    removeLinkReference: vi.fn(async () => agentDetail()),
    settings: vi.fn(async () => ({ responseTargetHours: 24 })),
    saveSettings: vi.fn(async (settings) => settings),
    report: vi.fn(async () => report),
    draft: vi.fn(async () => drafted),
    ...overrides,
  };
}

/** API failure in the shape the shared client throws. */
export const apiError = (status: number, code?: string) => ({
  status,
  body: code ? { code, message: "Rejected" } : { message: "Rejected" },
});

export function renderHelpdesk(ui: ReactElement, path = "/support"): RenderResult {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={path} element={ui} />
          <Route path="*" element={<p>Navigated away</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
