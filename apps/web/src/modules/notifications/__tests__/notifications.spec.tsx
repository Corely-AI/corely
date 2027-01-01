import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NotificationListItem } from "@corely/contracts";
import { NotificationBell } from "../components/notification-bell";
import { formatNotificationTime } from "../components/notification-presentation";
import { deliveryRefreshInterval } from "../hooks/use-notification-broadcasts";
import { NotificationsPage } from "../screens/notifications-page";
import { SendNotificationPage } from "../screens/send-notification-page";

const api = vi.hoisted(() => ({
  listNotifications: vi.fn(),
  getUnreadCount: vi.fn(),
  markRead: vi.fn(),
  markAllRead: vi.fn(),
}));
const broadcasts = vi.hoisted(() => ({ review: vi.fn(), send: vi.fn(), list: vi.fn() }));
const access = vi.hoisted(() => ({ allowed: [] as string[], failed: false, refetch: vi.fn() }));
const listMembers = vi.hoisted(() => vi.fn());
const tenantAdmin = vi.hoisted(() => ({ session: null as object | null }));

vi.mock("react-i18next", async () => ({
  ...(await vi.importActual("react-i18next")),
  useTranslation: () => ({
    t: (key: string, options?: { count?: number }) =>
      options?.count === undefined ? key : `${key}:${options.count}`,
    i18n: { language: "en" },
  }),
}));
vi.mock("@/lib/auth-provider", () => ({ useAuth: () => ({ user: { userId: "me" } }) }));
vi.mock("@/shared/workspaces/workspace-provider", () => ({
  useWorkspace: () => ({ activeWorkspaceId: "workspace-a" }),
}));
vi.mock("@/shared/lib/permissions", () => ({
  useEffectivePermissions: () => ({
    isPending: false,
    data: access.failed
      ? undefined
      : { permissions: { allowAll: false, allowed: access.allowed, denied: [] } },
    refetch: access.refetch,
  }),
  hasPermission: (set: { allowed: string[] } | undefined, key: string) =>
    !!set?.allowed.includes(key),
}));
vi.mock("@corely/web-shared/lib/tenant-admin-session", () => ({
  getTenantAdminSession: () => tenantAdmin.session,
}));
vi.mock("@/lib/notifications-api", () => ({ notificationsApi: api }));
vi.mock("@/lib/notification-broadcasts-api", () => ({ notificationBroadcastsApi: broadcasts }));
vi.mock("@/shared/workspaces/workspaces-api", () => ({ workspacesApi: { listMembers } }));

const item = (id: string, overrides: Partial<NotificationListItem> = {}): NotificationListItem => ({
  id,
  tenantId: "tenant",
  workspaceId: "workspace-a",
  type: "test",
  severity: "info",
  title: `Title ${id}`,
  body: `Body ${id}`,
  resource: { module: "crm", entityType: "lead", entityId: id, url: `/opened/${id}` },
  readAt: null,
  createdAt: new Date().toISOString(),
  ...overrides,
});
const page = (items: unknown[], hasNextPage = false, number = 1) => ({
  items,
  pageInfo: { page: number, pageSize: 20, total: items.length, hasNextPage },
});
const Search = () => <output data-testid="search">{useLocation().search}</output>;
const show = (ui: ReactElement, url = "/") => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Search />
        <Routes>
          <Route path="/" element={ui} />
          <Route path="/opened/:id" element={<p>Opened</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return client;
};

beforeEach(() => {
  vi.resetAllMocks();
  access.allowed = [];
  access.failed = false;
  tenantAdmin.session = null;
  api.listNotifications.mockResolvedValue(page([item("a"), item("b", { readAt: "2026-12-01" })]));
  api.getUnreadCount.mockResolvedValue({ count: 12 });
  api.markRead.mockResolvedValue(undefined);
  api.markAllRead.mockResolvedValue(undefined);
  broadcasts.list.mockResolvedValue(page([]));
  listMembers.mockResolvedValue({
    members: [
      { userId: "lena", name: "Lena", email: "lena@example.test", status: "ACTIVE" },
      { userId: "ben", name: "Ben", email: "ben@example.test", status: "ACTIVE" },
      { userId: "old", name: "Old member", status: "DISABLED" },
    ],
  });
});
afterEach(cleanup);

describe("Recent sends refresh", () => {
  const now = Date.parse("2027-01-01T12:00:00Z");
  const sent = (secondsAgo: number, status: "SENDING" | "DELIVERED" = "SENDING") => ({
    status,
    sentAt: new Date(now - secondsAgo * 1000).toISOString(),
  });

  it("slows down when a delivery is late and stops when all are delivered", () => {
    expect(deliveryRefreshInterval([sent(5), sent(3600)], now)).toBe(3_000);
    expect(deliveryRefreshInterval([sent(3600), sent(5, "DELIVERED")], now)).toBe(30_000);
    expect(deliveryRefreshInterval([sent(5, "DELIVERED")], now)).toBe(false);
    expect(deliveryRefreshInterval([], now)).toBe(false);
  });
});

describe("Notification inbox", () => {
  it("caps the badge, opens a linked row and marks it read", async () => {
    show(<NotificationBell />);
    expect((await screen.findByTestId("notification-badge")).textContent).toBe("9+");
    fireEvent.click(screen.getByRole("button", { name: "notifications.bellUnread:12" }));
    fireEvent.click(await screen.findByRole("link", { name: /Title a/ }));
    await screen.findByText("Opened");
    expect(api.markRead.mock.calls).toEqual([["a"]]);
  });

  it.each([
    ["fails", false, "12"],
    ["succeeds", true, "1"],
  ])("does not refresh while mark-all is pending, then does when it %s", async (_, ok, badge) => {
    let settle: () => void = () => undefined;
    api.getUnreadCount.mockResolvedValue({ count: 5 });
    api.markAllRead.mockReturnValue(
      new Promise<void>((resolve, reject) => {
        settle = ok ? resolve : () => reject(new Error("offline"));
      })
    );
    const client = show(<NotificationsPage />);
    const count = () => screen.getByRole("tab", { name: /notifications.unread/ }).textContent;
    await waitFor(() => expect(count()).toContain("5"));
    await screen.findByText("Title a");
    fireEvent.click(screen.getByRole("button", { name: "notifications.markAllRead" }));
    await waitFor(() => expect(count()).not.toContain("5"));
    api.getUnreadCount.mockClear();
    api.listNotifications.mockClear();
    // A poll, a window focus or a newly opened inbox would ask for a refresh like this.
    await act(() => client.invalidateQueries());
    expect(api.getUnreadCount).not.toHaveBeenCalled();
    expect(api.listNotifications).not.toHaveBeenCalled();
    api.getUnreadCount.mockResolvedValue({ count: Number(badge) });
    settle();
    await waitFor(() => expect(count()).toContain(badge));
    expect(api.listNotifications).toHaveBeenCalled();
  });

  it.each([
    ["common.loadMore", () => Promise.resolve(page([item("a")], true))],
    ["common.retry", () => Promise.reject(new Error("offline"))],
  ])("does not fetch through %s while mark-all is pending", async (name, load) => {
    let finish: () => void = () => undefined;
    api.listNotifications.mockImplementation(load);
    api.markAllRead.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    show(<NotificationsPage />);
    const button = () => screen.getByRole<HTMLButtonElement>("button", { name });
    await screen.findByRole("button", { name });
    fireEvent.click(await screen.findByRole("button", { name: "notifications.markAllRead" }));
    await waitFor(() => expect(button().disabled).toBe(true));
    api.listNotifications.mockClear();
    fireEvent.click(button());
    expect(api.listNotifications).not.toHaveBeenCalled();
    finish();
    await waitFor(() => expect(button().disabled).toBe(false));
  });

  it("keeps the keyboard position after marking rows read", async () => {
    let unread = [item("a"), item("b")];
    api.listNotifications.mockImplementation(async () => page(unread));
    api.markRead.mockImplementation(async (id: string) => {
      unread = unread.filter((row) => row.id !== id);
    });
    show(<NotificationsPage />, "/?status=unread");
    const dot = await screen.findByRole("button", { name: /: Title a$/ });
    dot.focus();
    fireEvent.click(dot);
    await waitFor(() => expect(screen.queryByText("Title a")).toBeNull());
    expect(document.activeElement).toBe(screen.getByText("Title b").closest("li"));
  });

  it("keeps focus off mark all when the panel opens", async () => {
    show(<NotificationBell />);
    await screen.findByTestId("notification-badge");
    fireEvent.click(screen.getByRole("button", { name: "notifications.bellUnread:12" }));
    const panel = await screen.findByRole("dialog");
    await within(panel).findByRole("button", { name: "notifications.markAllRead" });
    await waitFor(() => expect(document.activeElement).toBe(panel));
  });

  it("announces urgency without relying on the icon", async () => {
    api.listNotifications.mockResolvedValue(
      page([item("a", { severity: "critical" }), item("b", { severity: "warning" }), item("c")])
    );
    show(<NotificationsPage />);
    expect(
      await screen.findByRole("link", { name: /notifications.severity.critical: Title a/ })
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /notifications.severity.warning: Title b/ })
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: /Title c/ }).textContent).not.toContain("severity");
  });

  it("opens and keeps the unread tab in the URL", async () => {
    show(<NotificationsPage />, "/?status=unread&from=mail");
    const tab = (name: RegExp) => screen.getByRole("tab", { name });
    expect(tab(/notifications.unread/).getAttribute("aria-selected")).toBe("true");
    await waitFor(() =>
      expect(api.listNotifications).toHaveBeenCalledWith(
        expect.objectContaining({ status: "unread" })
      )
    );
    fireEvent.mouseDown(tab(/notifications.all/));
    await waitFor(() => expect(screen.getByTestId("search").textContent).toBe("?from=mail"));
    fireEvent.mouseDown(tab(/notifications.unread/));
    await waitFor(() =>
      expect(screen.getByTestId("search").textContent).toBe("?from=mail&status=unread")
    );
  });

  it("does not mark an already read row again", async () => {
    show(<NotificationsPage />);
    fireEvent.click(await screen.findByRole("link", { name: /Title b/ }));
    await screen.findByText("Opened");
    expect(api.markRead).not.toHaveBeenCalled();
  });

  it("returns a row to unread when the server rejects the change", async () => {
    api.markRead.mockRejectedValue(new Error("offline"));
    show(<NotificationsPage />);
    const name = /Title a$/;
    fireEvent.click(await screen.findByRole("button", { name }));
    await waitFor(() => expect(api.listNotifications).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("button", { name })).toBeTruthy();
  });

  it("restores the count and rows when marking all read fails and the refresh fails too", async () => {
    show(<NotificationsPage />);
    await screen.findByText("Title a");
    const name = "notifications.markAllRead";
    await screen.findByRole("button", { name });
    api.markAllRead.mockRejectedValue(new Error("offline"));
    api.getUnreadCount.mockRejectedValue(new Error("offline"));
    api.listNotifications.mockRejectedValue(new Error("offline"));
    fireEvent.click(screen.getByRole("button", { name }));
    await waitFor(() => expect(api.getUnreadCount).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("button", { name })).toBeTruthy();
    expect(screen.getByText("12")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Title a$/ })).toBeTruthy();
  });

  it("shows a written message in full and shortens other notifications", async () => {
    api.listNotifications.mockResolvedValue(
      page([item("a"), item("b", { type: "notifications.broadcast" })])
    );
    show(<NotificationsPage />);
    expect((await screen.findByText("Body a")).className).toContain("line-clamp-2");
    expect(screen.getByText("Body b").className).not.toContain("line-clamp");
  });

  it("loads older notifications without repeating shifted rows", async () => {
    api.listNotifications.mockImplementation(({ page: number }: { page: number }) =>
      Promise.resolve(
        number === 1 ? page([item("a"), item("b")], true) : page([item("b"), item("c")], false, 2)
      )
    );
    show(<NotificationsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "common.loadMore" }));
    await screen.findByText("Title c");
    expect(screen.getAllByText("Title b")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "common.loadMore" })).toBeNull();
  });

  it("offers retry after a failed load, then shows the empty state", async () => {
    api.listNotifications.mockRejectedValueOnce(new Error("offline"));
    api.listNotifications.mockResolvedValue(page([]));
    show(<NotificationsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "common.retry" }));
    expect(await screen.findByText("notifications.emptyAll")).toBeTruthy();
  });

  it("shows relative time for a week, then the date", () => {
    const now = Date.parse("2027-01-10T12:00:00Z");
    expect(formatNotificationTime("2027-01-10T11:55:00Z", "en", now)).toBe("5 minutes ago");
    expect(formatNotificationTime("2027-01-09T11:00:00Z", "de", now)).toBe("gestern");
    expect(formatNotificationTime("2026-12-20T12:00:00Z", "en", now)).toBe("Dec 20, 2026");
  });
});

describe("Send notification", () => {
  const write = () => {
    fireEvent.change(screen.getByLabelText("notifications.send.titleLabel"), {
      target: { value: " Closed " },
    });
    fireEvent.change(screen.getByLabelText("notifications.send.bodyLabel"), {
      target: { value: "Back on Monday" },
    });
  };
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

  beforeEach(() => {
    access.allowed = ["notifications.broadcast"];
    broadcasts.review.mockResolvedValue({ id: "draft", recipientCount: 2, expiresAt: "" });
  });

  it("hides the action and the form without permission", async () => {
    access.allowed = [];
    show(<NotificationsPage />);
    await screen.findByText("Title a");
    expect(screen.queryByRole("link", { name: "notifications.send.title" })).toBeNull();
    cleanup();
    show(<SendNotificationPage />);
    expect(screen.getByRole("alert").textContent).toBe("notifications.send.denied");
    expect(broadcasts.list).not.toHaveBeenCalled();
  });

  it("hides sending in a tenant admin session", async () => {
    tenantAdmin.session = {};
    show(<NotificationsPage />);
    await screen.findByText("Title a");
    expect(screen.queryByRole("link", { name: "notifications.send.title" })).toBeNull();
    cleanup();
    show(<SendNotificationPage />);
    expect(screen.getByRole("alert").textContent).toBe("notifications.send.denied");
  });

  it("returns the focus to the form when the confirmation closes", async () => {
    broadcasts.send.mockResolvedValue({ id: "draft" });
    show(<SendNotificationPage />);
    const title = screen.getByLabelText("notifications.send.titleLabel");
    for (const close of ["notifications.send.edit", "notifications.send.confirm"]) {
      write();
      click("notifications.send.review");
      const button = await screen.findByRole("button", { name: close });
      button.focus();
      fireEvent.click(button);
      await waitFor(() => expect(document.activeElement).toBe(title));
    }
  });

  it("does not submit when Enter is pressed in the people search", async () => {
    const { RecipientPicker } = await import("../components/recipient-picker");
    show(<RecipientPicker selected={[]} onChange={vi.fn()} />);
    expect(fireEvent.keyDown(await screen.findByRole("searchbox"), { key: "Enter" })).toBe(false);
  });

  it("offers retry when the permission check fails", () => {
    access.failed = true;
    show(<SendNotificationPage />);
    expect(screen.getByText("notifications.send.accessError")).toBeTruthy();
    expect(screen.queryByText("notifications.send.denied")).toBeNull();
    click("common.retry");
    expect(access.refetch).toHaveBeenCalledOnce();
  });

  it("locks the message while it is being sent", async () => {
    let finish: (value: object) => void = () => undefined;
    broadcasts.send.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    show(<SendNotificationPage />);
    write();
    click("notifications.send.review");
    await screen.findByText("notifications.send.recipientCount:2");
    click("notifications.send.confirm");
    const title = screen.getByLabelText<HTMLInputElement>("notifications.send.titleLabel");
    await waitFor(() => expect(title.matches(":disabled")).toBe(true));
    for (const select of screen.getAllByRole("combobox")) {
      expect(select.matches(":disabled")).toBe(true);
    }
    finish({ id: "draft" });
    await waitFor(() => expect(title.value).toBe(""));
    expect(title.matches(":disabled")).toBe(false);
  });

  it("sends only after the reviewed recipient count is confirmed", async () => {
    broadcasts.send.mockResolvedValue({ id: "draft" });
    show(<SendNotificationPage />);
    click("notifications.send.review");
    expect(screen.getByRole("alert").textContent).toBe("notifications.send.missing.title");
    write();
    click("notifications.send.review");
    await screen.findByText("notifications.send.recipientCount:2");
    expect(broadcasts.review.mock.calls[0][0]).toEqual({
      title: "Closed",
      body: "Back on Monday",
      audience: { kind: "ALL" },
    });
    expect(broadcasts.send).not.toHaveBeenCalled();
    // A repeated Enter must not send a message that cannot be recalled.
    expect(document.activeElement?.textContent).toBe("notifications.send.edit");
    click("notifications.send.confirm");
    await waitFor(() => expect(broadcasts.send.mock.calls[0]?.[0]).toBe("draft"));
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLInputElement>("notifications.send.titleLabel").value).toBe(
        ""
      )
    );
  });

  it("discards a review that returns after the message changed", async () => {
    let finish: (value: object) => void = () => undefined;
    broadcasts.review.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    show(<SendNotificationPage />);
    write();
    click("notifications.send.review");
    await waitFor(() => expect(broadcasts.review).toHaveBeenCalled());
    fireEvent.change(screen.getByLabelText("notifications.send.titleLabel"), {
      target: { value: "Changed" },
    });
    finish({ id: "draft", recipientCount: 2, expiresAt: "" });
    await screen.findByRole("button", { name: "notifications.send.review" });
    expect(screen.queryByText("notifications.send.recipientCount:2")).toBeNull();
  });

  it("asks for a new review when the confirmed one expired", async () => {
    broadcasts.send.mockRejectedValue(Object.assign(new Error("conflict"), { status: 409 }));
    show(<SendNotificationPage />);
    write();
    click("notifications.send.review");
    await screen.findByText("notifications.send.recipientCount:2");
    click("notifications.send.confirm");
    expect((await screen.findByRole("alert")).textContent).toBe("notifications.send.expired");
    click("notifications.send.review");
    await waitFor(() => expect(broadcasts.review).toHaveBeenCalledTimes(2));
  });

  it("picks active members by search", async () => {
    const { RecipientPicker } = await import("../components/recipient-picker");
    const onChange = vi.fn();
    show(<RecipientPicker selected={["ben"]} onChange={onChange} />);
    const list = await screen.findByText("lena@example.test");
    expect(screen.queryByText("Old member")).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "LENA" } });
    expect(screen.queryByText("ben@example.test")).toBeNull();
    fireEvent.click(within(list.closest("label")!).getByRole("checkbox"));
    expect(onChange).toHaveBeenCalledWith(["ben", "lena"]);
  });

  it("keeps someone who is no longer active removable", async () => {
    const { RecipientPicker } = await import("../components/recipient-picker");
    const onChange = vi.fn();
    show(<RecipientPicker selected={["ben", "old"]} onChange={onChange} />);
    const chip = (await screen.findByText("notifications.send.inactivePerson")).closest("li")!;
    fireEvent.click(within(chip).getByRole("button"));
    expect(onChange).toHaveBeenCalledWith(["ben"]);
  });
});
