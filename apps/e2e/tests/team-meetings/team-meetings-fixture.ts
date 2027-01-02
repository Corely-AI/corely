import { randomUUID } from "node:crypto";
import { expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import {
  TeamMeetingsPermissions,
  type AddAgendaItem,
  type TeamMeetingDetail,
  type UpdateAgendaItem,
  type UpdateTeamMeeting,
} from "@corely/contracts";
import { seedTestData } from "../../utils/testData.ts";
import { getPrisma } from "../directory/helpers/db.ts";
import { buildAuthHeaders, loginAsSeededUser, type AuthContext } from "../helpers/auth.ts";

const apiUrl = process.env.API_URL ?? "http://localhost:3000";

type Credentials = { email: string; password: string };
export type Actor = { auth: AuthContext; credentials: Credentials; userId: string };

/** The app whose enablement switches assistance for a tenant (`ai-copilot.manifest.ts`). */
const assistanceApp = "ai-copilot";

/**
 * Permission keys of the Tasks app (`tasks.manifest.ts`). The contracts package exports no
 * constant for them.
 */
const TasksPermissions = {
  read: "tasks.read",
  manage: "tasks.manage",
  completeOwn: "tasks.own.update",
} as const;

/** A day from today at the given UTC time, so the run does not depend on the machine's zone. */
export function inDays(days: number, hour: number, minute = 0): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  date.setUTCHours(hour, minute, 0, 0);
  return date.toISOString();
}

/**
 * One tenant with People and Meetings enabled: a manager (owner, no staff profile), an organizer
 * and an attendee who may take part and have staff profiles, a colleague who exists only as a
 * staff profile, and an outsider whose role does not include Meetings.
 *
 * With `tasks`, Tasks is enabled as well: the organizer may create tasks, the attendee sees and
 * completes their own. Without it, nobody in the tenant has access to Tasks.
 *
 * With `assistance`, the tenant's `ai-copilot` app is on, which is the switch drafts follow.
 * Without it the app is not installed and the meeting pages offer no drafts.
 */
export async function teamMeetingsFixture(
  request: APIRequestContext,
  options: { tasks?: boolean; assistance?: boolean } = {}
) {
  const seeded = await seedTestData();
  if (!seeded) {
    throw new Error("Test data could not be seeded");
  }
  const tenantId = seeded.tenant.id;
  const workspaceId = seeded.workspace.id;
  const managerAuth = await loginAsSeededUser(request, seeded);
  const prisma = getPrisma();

  // Meetings ships disabled. Enabling apps needs a host administrator, so the opt-in is seeded.
  await prisma.tenantFeatureOverride.create({
    data: {
      tenantId,
      featureKey: "app.team-meetings.enabled",
      valueJson: JSON.stringify(true),
      updatedBy: seeded.user.id,
    },
  });
  await prisma.tenantAppInstall.createMany({
    data: [
      "people",
      "team-meetings",
      ...(options.tasks ? ["tasks"] : []),
      ...(options.assistance ? [assistanceApp] : []),
    ].map((appId) => ({
      tenantId,
      appId,
      enabled: true,
      installedVersion: "1.0.0",
      enabledByUserId: seeded.user.id,
      enabledAt: new Date(),
    })),
  });
  /** Switches the tenant's assistance app, as a host administrator would. */
  const setAssistance = async (enabled: boolean) => {
    const featureKey = `app.${assistanceApp}.enabled`;
    const valueJson = JSON.stringify(enabled);
    await prisma.tenantFeatureOverride.upsert({
      where: { tenantId_featureKey: { tenantId, featureKey } },
      create: { tenantId, featureKey, valueJson, updatedBy: seeded.user.id },
      update: { valueJson },
    });
  };
  if (options.assistance) {
    // The app ships disabled, like Meetings.
    await setAssistance(true);
  }

  const { passwordHash } = await prisma.user.findUniqueOrThrow({ where: { id: seeded.user.id } });
  const { tenant, workspace } = seeded;
  const { password } = seeded.user;
  async function member(name: string, roleName: string, permissionKeys: string[]): Promise<Actor> {
    const role = await prisma.role.create({ data: { tenantId, name: roleName } });
    await prisma.rolePermissionGrant.createMany({
      data: permissionKeys.map((permissionKey) => ({
        tenantId,
        roleId: role.id,
        permissionKey,
        effect: "ALLOW" as const,
      })),
    });
    const email = `${randomUUID()}@example.invalid`;
    const user = await prisma.user.create({
      data: { email, name, passwordHash, status: "ACTIVE" },
    });
    await prisma.membership.create({ data: { tenantId, userId: user.id, roleId: role.id } });
    await prisma.workspaceMembership.create({
      data: { workspaceId, userId: user.id, role: "MEMBER", status: "ACTIVE" },
    });
    const credentials = { email, password };
    const auth = await loginAsSeededUser(request, {
      tenant,
      workspace,
      user: { id: user.id, ...credentials },
    });
    return { auth, credentials, userId: user.id };
  }

  const manager: Actor = { auth: managerAuth, credentials: seeded.user, userId: seeded.user.id };
  const participate = [TeamMeetingsPermissions.participate];
  const withTasks = (...keys: string[]) => [...participate, ...(options.tasks ? keys : [])];
  const organizer = await member(
    "Olivia Organizer",
    "Meeting organizer",
    withTasks(TasksPermissions.read, TasksPermissions.manage)
  );
  const attendee = await member(
    "Arne Attendee",
    "Meeting attendee",
    withTasks(TasksPermissions.read, TasksPermissions.completeOwn)
  );
  // Signed in to the workspace, but the role carries no Meetings permission.
  const outsider = await member("Otto Outsider", "Directory reader", ["people.directory.read"]);

  async function send<T>(
    actor: Actor,
    method: "POST" | "PATCH" | "PUT" | "DELETE",
    path: string,
    data: object,
    expected = method === "POST" ? 201 : 200
  ): Promise<T> {
    const response = await request.fetch(`${apiUrl}${path}`, {
      method,
      headers: { ...buildAuthHeaders(actor.auth), "X-Idempotency-Key": randomUUID() },
      data,
    });
    expect(response.status(), `${method} ${path}: ${await response.text()}`).toBe(expected);
    return (await response.json()) as T;
  }
  async function get<T>(actor: Actor, path: string): Promise<T> {
    const response = await request.get(`${apiUrl}${path}`, {
      headers: buildAuthHeaders(actor.auth),
    });
    expect(response.status(), `GET ${path}: ${await response.text()}`).toBe(200);
    return (await response.json()) as T;
  }

  const addStaff = async (displayName: string, accountId: string | null = null) =>
    (await send<{ id: string }>(manager, "POST", "/people/staff", { displayName, accountId })).id;
  const staff = {
    organizer: await addStaff("Olivia Organizer", organizer.userId),
    attendee: await addStaff("Arne Attendee", attendee.userId),
    colleague: await addStaff("Carla Colleague"),
  };

  const meetingPath = (meetingId: string) => `/team-meetings/${meetingId}`;
  return {
    manager,
    organizer,
    attendee,
    outsider,
    staff,
    tenantId,
    /** Turns drafts on or off for the tenant; needs the `assistance` option. */
    setAssistance,
    /** Any API request as one of the accounts; the answer must have the expected status. */
    send,
    get,
    /** One more account with a staff profile, whose role holds only Meetings participation. */
    addParticipant: async (name: string, roleName: string) => {
      const actor = await member(name, roleName, participate);
      return { actor, staffId: await addStaff(name, actor.userId) };
    },
    /** The manager creates the meeting; `organizerStaffId` names who runs it. */
    createMeeting: (data: {
      title: string;
      startsAt: string;
      durationMinutes?: number | null;
      organizerStaffId: string;
      participantStaffIds: string[];
    }) => send<TeamMeetingDetail>(manager, "POST", "/team-meetings", data),
    getMeeting: (actor: Actor, meetingId: string) =>
      get<TeamMeetingDetail>(actor, meetingPath(meetingId)),
    updateMeeting: (actor: Actor, meetingId: string, data: UpdateTeamMeeting) =>
      send<TeamMeetingDetail>(actor, "PATCH", meetingPath(meetingId), data),
    /** Accepted when the organizer or a manager adds it, a suggestion from anyone else. */
    addItem: (actor: Actor, meetingId: string, data: Partial<AddAgendaItem> & { title: string }) =>
      send<TeamMeetingDetail>(actor, "POST", `${meetingPath(meetingId)}/agenda`, data),
    updateItem: (actor: Actor, meetingId: string, itemId: string, data: UpdateAgendaItem) =>
      send<TeamMeetingDetail>(actor, "PATCH", `${meetingPath(meetingId)}/agenda/${itemId}`, data),
  };
}

/** Signs the actor in through the Backoffice form in its own browser context. */
export async function openAs(
  browser: Browser,
  actor: Actor,
  viewport: { width: number; height: number },
  language = "en"
): Promise<Page> {
  const context = await browser.newContext({
    viewport,
    locale: "en-US",
    timezoneId: "Europe/Berlin",
    reducedMotion: "reduce",
  });
  await context.addInitScript(
    (value) => localStorage.setItem("Corely One ERP-language", value),
    language
  );
  const page = await context.newPage();
  await page.goto("/auth/login");
  // A cold dev server compiles the app on the first visit.
  await page.getByTestId("login-email").fill(actor.credentials.email, { timeout: 90_000 });
  await page.getByTestId("login-password").fill(actor.credentials.password);
  await page.getByTestId("login-submit").click();
  await expect(page).not.toHaveURL(/\/auth\/login/);
  return page;
}

/**
 * A screenshot of the whole page. The app shell scrolls inside `<main>`, so the document never
 * grows and a full-page shot would stop at the window. The window is made as tall as the page
 * content for the shot.
 */
export async function captureFullPage(page: Page, path: string): Promise<void> {
  const size = page.viewportSize();
  // The pointer rests on the last control that was clicked; its hover style is not the state.
  await page.mouse.move(0, 0);
  if (size) {
    let height = size.height;
    // A scroll area inside another one hides its own part, so measure again after growing.
    for (let round = 0; round < 3; round += 1) {
      const hidden = await page.evaluate(() =>
        Math.max(
          0,
          ...[...document.querySelectorAll("main, main *")]
            .filter(
              (element) =>
                element.clientHeight > innerHeight / 2 &&
                /auto|scroll/.test(getComputedStyle(element).overflowY)
            )
            .map((element) => element.scrollHeight - element.clientHeight)
        )
      );
      if (hidden === 0) {
        break;
      }
      height += hidden;
      await page.setViewportSize({ width: size.width, height });
    }
  }
  // Buttons fade back in after a command; wait for that instead of catching them mid-way.
  await page.screenshot({ path, fullPage: true, animations: "disabled" });
  if (size) {
    await page.setViewportSize(size);
  }
}
