import { randomUUID } from "node:crypto";
import { expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { RosterPeriodViewSchema, type RosterPeriodView } from "@corely/contracts";
import { seedTestData } from "../../utils/testData.ts";
import { getPrisma } from "../directory/helpers/db.ts";
import { buildAuthHeaders, loginAsSeededUser, type AuthContext } from "../helpers/auth.ts";

const apiUrl = process.env.API_URL ?? "http://localhost:3000";
const timezone = "Europe/Berlin";
const staffPermissions = [
  "shifts.self.read",
  "people.self.read",
  "requests.read",
  "requests.own.submit",
];

type Credentials = { email: string; password: string };
export type Actor = { auth: AuthContext; credentials: Credentials };
export type StaffActor = Actor & { staffId: string };

/** Civil date `days` from now, far enough ahead that no seeded shift has started. */
export function civilDate(days: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(
    new Date(Date.now() + days * 86_400_000)
  );
}

/** One tenant with a manager (owner), and staff accounts that only have self-service access. */
export async function shiftsFixture(request: APIRequestContext) {
  const seeded = await seedTestData();
  if (!seeded) {
    throw new Error("Test data could not be seeded");
  }
  const tenantId = seeded.tenant.id;
  const workspaceId = seeded.workspace.id;
  const manager = await loginAsSeededUser(request, seeded);
  const prisma = getPrisma();

  async function call(
    auth: AuthContext,
    method: "GET" | "POST" | "PATCH",
    path: string,
    data?: unknown
  ) {
    const response = await request.fetch(`${apiUrl}${path}`, {
      method,
      headers: { ...buildAuthHeaders(auth), "X-Idempotency-Key": randomUUID() },
      data,
    });
    return { status: response.status(), body: await response.json().catch(() => null) };
  }
  async function manage(method: "GET" | "POST" | "PATCH", path: string, data?: unknown) {
    const { status, body } = await call(manager, method, path, data);
    expect(status, `${method} ${path}: ${JSON.stringify(body)}`).toBeLessThan(300);
    return body;
  }

  // Shifts ships disabled. Enabling apps needs a host administrator, so the opt-in is seeded.
  await prisma.tenantFeatureOverride.create({
    data: {
      tenantId,
      featureKey: "app.shifts.enabled",
      valueJson: JSON.stringify(true),
      updatedBy: seeded.user.id,
    },
  });
  for (const app of ["people", "requests", "shifts"]) {
    await prisma.tenantAppInstall.create({
      data: {
        tenantId,
        appId: app,
        enabled: true,
        installedVersion: "1.0.0",
        enabledByUserId: seeded.user.id,
        enabledAt: new Date(),
      },
    });
  }
  for (const kind of ["SHIFT_CLAIM", "SHIFT_SWAP"]) {
    await manage("POST", `/operational-requests/routing/${kind}`, {
      reviewerUserId: seeded.user.id,
    });
  }

  const role = await prisma.role.create({ data: { tenantId, name: "Shift staff" } });
  await prisma.rolePermissionGrant.createMany({
    data: staffPermissions.map((permissionKey) => ({
      tenantId,
      roleId: role.id,
      permissionKey,
      effect: "ALLOW" as const,
    })),
  });
  const { passwordHash } = await prisma.user.findUniqueOrThrow({ where: { id: seeded.user.id } });

  async function addStaff(displayName: string): Promise<StaffActor> {
    const email = `${randomUUID()}@example.invalid`;
    const user = await prisma.user.create({
      data: { email, name: displayName, passwordHash, status: "ACTIVE" },
    });
    await prisma.membership.create({ data: { tenantId, userId: user.id, roleId: role.id } });
    await prisma.workspaceMembership.create({
      data: { workspaceId, userId: user.id, role: "MEMBER", status: "ACTIVE" },
    });
    const profile = await manage("POST", "/people/staff", { displayName, accountId: user.id });
    const auth = await loginAsSeededUser(request, {
      ...seeded!,
      user: { ...seeded!.user, id: user.id, email },
    });
    return { auth, staffId: profile.id, credentials: { email, password: seeded!.user.password } };
  }

  const roster = async (id: string): Promise<RosterPeriodView> =>
    RosterPeriodViewSchema.parse(await manage("GET", `/shifts/periods/${id}`));
  const createRoster = async (
    shifts: { date: string; label: string; staffId: string | null }[]
  ): Promise<RosterPeriodView> => {
    const created = await manage("POST", "/shifts/periods", {
      name: "Studio week",
      timezone,
      startDate: civilDate(2),
      endDate: civilDate(8),
    });
    for (const shift of shifts) {
      const { version } = await roster(created.id);
      await manage("POST", `/shifts/periods/${created.id}/shifts`, {
        version,
        shift: { ...shift, startTime: "09:00", endTime: "13:00" },
      });
    }
    return roster(created.id);
  };

  return {
    manager: { auth: manager, credentials: seeded.user },
    call,
    addStaff,
    roster,
    createRoster,
  };
}

/** Signs the actor in through the Backoffice form in its own browser context. */
export async function openAs(
  browser: Browser,
  actor: Actor,
  viewport: { width: number; height: number }
): Promise<Page> {
  const context = await browser.newContext({
    viewport,
    locale: "en-US",
    timezoneId: timezone,
    reducedMotion: "reduce",
  });
  await context.addInitScript(() => localStorage.setItem("Corely One ERP-language", "en"));
  const page = await context.newPage();
  await page.goto("/auth/login");
  await page.getByLabel("Email address").fill(actor.credentials.email);
  await page.getByLabel("Password").fill(actor.credentials.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/auth\/login/);
  return page;
}
