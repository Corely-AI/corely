import { expect, type BrowserContext, type Route } from "@playwright/test";
import type {
  ClockifyUser,
  TimeCorrectionView,
  TimeDay,
  TimeEntryType,
  TimeFreshness,
  TimeMonthView,
  TimeRecordFlag,
  TimeRecordView,
  TimeSourceView,
  TimeStaffLink,
  TimeSyncResult,
} from "@corely/contracts";
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";
import { TimePeriodMock } from "./time-period-mock";

// Synthetic, stateful stand-in for the Time API. No real Clockify account or data is used.
export const SYNTHETIC_KEY = "synthetic-clockify-key-0001";
export const MONTH = "2026-11";
const timeZone = "Europe/Berlin";
const syncedAt = "2026-11-28T06:00:00.000Z";
const staff = [
  { staffId: "staff-ada", displayName: "Ada Synthetic" },
  { staffId: "staff-ben", displayName: "Ben Synthetic" },
  { staffId: "staff-cleo", displayName: "Cleo Synthetic" },
];
const providerUsers: ClockifyUser[] = [
  { id: "cfy-ada", name: "Ada Synthetic", email: "ada@example.invalid", status: "ACTIVE" },
  { id: "cfy-ben", name: "Ben Synthetic", email: "ben@example.invalid", status: "ACTIVE" },
  { id: "cfy-cleo", name: "Cleo Synthetic", email: "cleo@example.invalid", status: "ACTIVE" },
];

function record(
  id: string,
  workDate: string,
  startAt: string,
  endAt: string | null,
  type: TimeEntryType = "REGULAR",
  flags: TimeRecordFlag[] = []
): TimeRecordView {
  const seconds = endAt ? (Date.parse(endAt) - Date.parse(startAt)) / 1000 : null;
  const interval = { startAt, endAt, type };
  return {
    id,
    staffId: "staff-ada",
    workDate,
    origin: "provider",
    source: {
      provider: "clockify",
      providerEntryId: id.replace("clockify:", ""),
      providerUserId: "cfy-ada",
      providerWorkspaceId: "syntheticws01",
      connectionId: "conn-1",
      revision: 1,
      revisionCount: 1,
      firstSeenAt: syncedAt,
      lastSeenAt: syncedAt,
      removedAtSource: null,
    },
    original: interval,
    effective: interval,
    description: null,
    durationSeconds: seconds,
    countedSeconds: seconds ?? 0,
    flags,
    corrected: false,
    pendingCorrectionId: null,
    sourceHistory: [{ ...interval, revision: 1, seenAt: syncedAt }],
  };
}

export class TimeApiState {
  records: TimeRecordView[] = [
    record("clockify:e1", "2026-11-02", "2026-11-02T07:00:00.000Z", "2026-11-02T15:30:00.000Z"),
    record(
      "clockify:e2",
      "2026-11-02",
      "2026-11-02T11:00:00.000Z",
      "2026-11-02T11:30:00.000Z",
      "BREAK"
    ),
    record(
      "clockify:e3",
      "2026-11-03",
      "2026-11-03T21:00:00.000Z",
      "2026-11-04T01:00:00.000Z",
      "REGULAR",
      ["crossesMidnight"]
    ),
    record(
      "clockify:e4",
      "2026-11-04",
      "2026-11-04T07:00:00.000Z",
      "2026-11-04T12:00:00.000Z",
      "REGULAR",
      ["overlapping"]
    ),
    record(
      "clockify:e5",
      "2026-11-04",
      "2026-11-04T11:00:00.000Z",
      "2026-11-04T14:00:00.000Z",
      "REGULAR",
      ["overlapping"]
    ),
    record("clockify:e6", "2026-11-05", "2026-11-05T07:00:00.000Z", null, "REGULAR", ["running"]),
  ];
  corrections: TimeCorrectionView[] = [];
  connection: TimeSourceView["connection"] = null;
  links = new Map<string, TimeStaffLink>();
  lastSync: TimeSyncResult | null = null;
  freshness: TimeFreshness = {
    provider: "clockify",
    connectionStatus: "none",
    lastAttemptAt: null,
    lastSuccessfulSyncAt: null,
    lastError: null,
    partial: false,
    windowFrom: null,
    windowTo: null,
  };
  failures = new Set<string>();
  /** `?month=` of each month read (null: the API chose the workspace's current month). */
  monthQueries: Array<string | null> = [];
  savedKeys: string[] = [];
  periods = new TimePeriodMock(this, staff);

  /** A later sync stops the running timer (removes the period's only blocker). */
  stopTimer() {
    const item = this.records.find((value) => value.id === "clockify:e6")!;
    item.effective = { ...item.effective, endAt: "2026-11-05T15:00:00.000Z" };
    item.original = item.effective;
    item.flags = [];
    item.durationSeconds = 8 * 3600;
    item.countedSeconds = 8 * 3600;
  }

  /** Clockify revises an exported entry: one more hour on 2 November. */
  reviseAfterExport() {
    const item = this.records.find((value) => value.id === "clockify:e1")!;
    const previousEnd = item.effective.endAt;
    if (!previousEnd) {
      throw new Error("The synthetic entry must be complete before revising it");
    }
    const endAt = new Date(Date.parse(previousEnd) + 3600000).toISOString();
    item.effective = { ...item.effective, endAt };
    item.original = item.effective;
    item.durationSeconds = (item.durationSeconds ?? 0) + 3600;
    item.countedSeconds += 3600;
    this.periods.reopen("staff-ada", "sourceChanged");
  }

  /** Clockify moves an exported entry within its day: same per-day totals, new content. */
  moveWithinDay() {
    const item = this.records.find((value) => value.id === "clockify:e1")!;
    const shift = (value: string | null) =>
      value ? new Date(Date.parse(value) + 30 * 60 * 1000).toISOString() : value;
    item.effective = {
      ...item.effective,
      startAt: shift(item.effective.startAt) as string,
      endAt: shift(item.effective.endAt),
    };
    item.original = item.effective;
    this.periods.reopen("staff-ada", "sourceChanged");
  }

  connected() {
    const connection = {
      id: "conn-1",
      status: "active",
      displayName: "Synthetic Clockify",
      clockifyWorkspaceId: "syntheticws01",
      region: "euc1",
      hasSecret: true,
      updatedAt: syncedAt,
    } satisfies NonNullable<TimeSourceView["connection"]>;
    this.connection = connection;
    this.freshness = {
      ...this.freshness,
      connectionStatus: "active",
      lastAttemptAt: syncedAt,
      lastSuccessfulSyncAt: syncedAt,
      windowFrom: "2026-09-30T22:00:00.000Z",
      windowTo: "2026-11-30T23:00:00.000Z",
    };
    return connection;
  }

  /** Pre-existing explicit links for the employee and review journeys. */
  linkDefaults() {
    for (const [index, member] of staff.slice(0, 2).entries()) {
      this.links.set(member.staffId, this.link(member.staffId, providerUsers[index]));
    }
  }

  link(staffId: string, user: ClockifyUser): TimeStaffLink {
    return {
      staffId,
      provider: "clockify",
      providerUserId: user.id,
      providerUserName: user.name,
      linkedAt: syncedAt,
      linkedBy: "user-manager",
    };
  }

  days(): TimeDay[] {
    const days = new Map<string, TimeDay>();
    for (const item of this.records) {
      const day = days.get(item.workDate) ?? {
        workDate: item.workDate,
        workedSeconds: 0,
        breakSeconds: 0,
        records: [],
      };
      day.records.push(item);
      const counted = item.flags.includes("voided") ? 0 : item.countedSeconds;
      if (item.effective.type === "BREAK") {
        day.breakSeconds += counted;
      } else if (item.effective.type === "REGULAR") {
        day.workedSeconds += counted;
      }
      days.set(item.workDate, day);
    }
    return [...days.values()];
  }

  month(month: string, privateReasons: boolean): TimeMonthView {
    const days = month === MONTH ? this.days() : [];
    return {
      staff: { id: "staff-ada", displayName: "Ada Synthetic" },
      month,
      timeZone,
      linked: month === MONTH,
      workedSeconds: days.reduce((sum, day) => sum + day.workedSeconds, 0),
      breakSeconds: days.reduce((sum, day) => sum + day.breakSeconds, 0),
      days,
      corrections: this.corrections
        .filter((item) => item.workDate?.startsWith(month))
        .map((item) => (privateReasons ? item : { ...item, reason: null, decisionNote: null })),
      freshness: this.freshness,
      canCorrect: true,
      evaluatedAt: syncedAt,
    };
  }

  sourceView(): TimeSourceView {
    return {
      connection: this.connection,
      freshness: this.freshness,
      lastSync: this.lastSync,
      staff: staff.map((member) => ({ ...member, link: this.links.get(member.staffId) ?? null })),
    };
  }
}

type Role = "staff" | "reviewer" | "manager";
const users: Record<Role, { userId: string; name: string }> = {
  staff: { userId: "user-ada", name: "Ada Synthetic" },
  reviewer: { userId: "user-morgan", name: "Morgan Reviewer" },
  manager: { userId: "user-manager", name: "Mina Manager" },
};

async function handle(route: Route, state: TimeApiState, role: Role) {
  const sent = route.request();
  const url = new URL(sent.url());
  const path = url.pathname.replace(/^\/api/, "");
  const method = sent.method();
  const headers = await sent.allHeaders();
  expect(headers["x-workspace-id"]).toBe("workspace-a");
  if (method !== "GET") {
    expect(headers["x-idempotency-key"]).toBeTruthy();
  }
  for (const status of [403, 500]) {
    if (state.failures.has(`${status}:${path}`)) {
      return route.fulfill({ status, json: { message: "Synthetic failure" } });
    }
  }
  const month = url.searchParams.get("month") ?? MONTH;
  if (method === "GET" && /^\/time\/(me|staff)/.test(path)) {
    state.monthQueries.push(url.searchParams.get("month"));
  }
  if (path === "/time/me" && month === "2026-08") {
    return route.fulfill({ status: 503, json: { message: "Synthetic outage" } });
  }
  if (path === "/time/me") {
    return route.fulfill({ json: state.month(month, true) });
  }
  if (path === "/time/me/corrections" && method === "POST") {
    const body = sent.postDataJSON();
    const target = state.records.find((item) => item.id === body.recordId) ?? null;
    const correction: TimeCorrectionView = {
      id: `corr-${state.corrections.length + 1}`,
      workspaceId: "workspace-a",
      staffId: "staff-ada",
      recordId: body.recordId ?? null,
      kind: body.kind,
      proposed:
        body.kind === "void" ? null : { startAt: body.startAt, endAt: body.endAt, type: body.type },
      original: target?.effective ?? null,
      basedOnRevision: target ? 1 : null,
      reason: body.reason,
      status: "pending",
      requestedBy: users.staff.userId,
      requestedAt: "2026-11-28T09:00:00.000Z",
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      version: 1,
      staffName: "Ada Synthetic",
      workDate: target?.workDate ?? body.startAt.slice(0, 10),
    };
    state.corrections.unshift(correction);
    if (target) {
      target.pendingCorrectionId = correction.id;
    }
    return route.fulfill({ status: 201, json: correction });
  }
  if (path === "/time/staff/staff-ada") {
    return route.fulfill({
      json: {
        ...state.month(month, true),
        period: state.periods.view("staff-ada", month, role === "staff"),
      },
    });
  }
  if (path === "/time/staff") {
    const view = state.month(month, true);
    return route.fulfill({
      json: {
        month,
        timeZone,
        freshness: state.freshness,
        pendingCorrections: state.corrections.filter((item) => item.status === "pending").length,
        canReview: role !== "staff",
        items: staff.map((member, index) => ({
          ...member,
          linked: state.links.has(member.staffId),
          workedSeconds: index === 0 ? view.workedSeconds : index === 1 ? 126000 : 0,
          breakSeconds: index === 0 ? view.breakSeconds : index === 1 ? 7200 : 0,
          flaggedRecords: index === 0 ? 4 : 0,
          pendingCorrections:
            index === 0 ? state.corrections.filter((item) => item.status === "pending").length : 0,
        })),
      },
    });
  }
  if (path === "/time/corrections") {
    return route.fulfill({
      json: {
        items: state.corrections.filter((item) => item.status === "pending"),
        evaluatedAt: syncedAt,
      },
    });
  }
  const decision = /^\/time\/corrections\/([^/]+)\/decision$/.exec(path);
  if (decision && method === "POST") {
    const body = sent.postDataJSON();
    const correction = state.corrections.find((item) => item.id === decision[1]);
    if (!correction || correction.version !== body.version) {
      return route.fulfill({ status: 409, json: { message: "stale" } });
    }
    Object.assign(correction, {
      status: body.decision === "approve" ? "approved" : "rejected",
      decidedBy: users.reviewer.userId,
      decidedAt: "2026-11-28T10:00:00.000Z",
      decisionNote: body.note,
      version: correction.version + 1,
    });
    const target = state.records.find((item) => item.id === correction.recordId);
    if (target) {
      target.pendingCorrectionId = null;
      if (body.decision === "approve" && correction.proposed) {
        target.effective = correction.proposed;
        target.corrected = true;
        const end = correction.proposed.endAt ? Date.parse(correction.proposed.endAt) : 0;
        target.durationSeconds = (end - Date.parse(correction.proposed.startAt)) / 1000;
        target.countedSeconds = target.durationSeconds;
      }
    }
    if (body.decision === "approve") {
      state.periods.reopen(correction.staffId, "correctionApproved");
    }
    return route.fulfill({ json: correction });
  }
  if (path === "/time/sources") {
    return route.fulfill({ json: state.sourceView() });
  }
  if (path === "/time/sources/clockify" && method === "PUT") {
    const body = sent.postDataJSON();
    state.savedKeys.push(body.apiKey);
    const connection = { ...state.connected(), displayName: body.displayName, region: body.region };
    state.connection = connection;
    return route.fulfill({ json: connection });
  }
  if (path === "/time/sources/clockify/test") {
    return route.fulfill({ json: { ok: true, error: null, userCount: providerUsers.length } });
  }
  if (path === "/time/sources/clockify/users") {
    return route.fulfill({ json: { items: providerUsers, error: null } });
  }
  const link = /^\/time\/sources\/links\/([^/]+)$/.exec(path);
  if (link) {
    const body = sent.postDataJSON();
    const user = providerUsers.find((item) => item.id === body.providerUserId);
    if (user) {
      state.links.set(link[1], state.link(link[1], user));
    } else {
      state.links.delete(link[1]);
    }
    return route.fulfill({ json: { staffId: link[1], link: state.links.get(link[1]) ?? null } });
  }
  if (path === "/time/sources/clockify/sync") {
    if (method !== "POST") {
      return route.fulfill({ status: 405 });
    }
    const limited = state.failures.has("sync:rate_limited");
    state.lastSync = {
      status: limited ? "partial" : "completed",
      error: limited ? "rate_limited" : null,
      windowFrom: "2026-09-30T22:00:00.000Z",
      windowTo: "2026-11-30T23:00:00.000Z",
      usersRead: limited ? 1 : 3,
      usersSkipped: limited ? 2 : 0,
      created: limited ? 0 : 14,
      revised: limited ? 0 : 2,
      unchanged: limited ? 6 : 31,
      removed: limited ? 0 : 1,
      restored: 0,
      unsupported: limited ? 0 : 1,
      finishedAt: "2026-11-28T10:05:00.000Z",
    };
    state.freshness = {
      ...state.freshness,
      lastAttemptAt: state.lastSync.finishedAt,
      lastSuccessfulSyncAt: limited
        ? state.freshness.lastSuccessfulSyncAt
        : state.lastSync.finishedAt,
      lastError: state.lastSync.error,
      partial: limited,
    };
    return route.fulfill({ json: state.lastSync });
  }
  const period = state.periods.handle(
    path,
    method,
    month,
    method === "GET" ? null : sent.postDataJSON(),
    role !== "staff"
  );
  if (period) {
    return route.fulfill(period);
  }
  return route.fulfill({ status: 404, json: { message: `Unhandled ${method} ${path}` } });
}

export async function timeContext(
  context: BrowserContext,
  state: TimeApiState,
  role: Role,
  language: "en" | "de" | "vi" = "en"
) {
  await legacyInvoiceTransport(context);
  await context.addInitScript(
    (value) => localStorage.setItem("Corely One ERP-language", value),
    language
  );
  await context.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: {
        userId: users[role].userId,
        name: users[role].name,
        email: `${role}@example.invalid`,
        activeTenantId: "tenant-a",
        activeWorkspaceId: "workspace-a",
        memberships: [
          { tenantId: "tenant-a", tenantName: "Linden", roleId: "member", roleName: "Member" },
        ],
      },
    })
  );
  await context.route(
    (url) => url.pathname.startsWith("/api/time/"),
    (route) => handle(route, state, role)
  );
}
