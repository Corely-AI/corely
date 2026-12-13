import { randomUUID } from "node:crypto";
import { expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { seedTestData } from "../../utils/testData.ts";
import { getPrisma } from "../directory/helpers/db.ts";
import { buildAuthHeaders, loginAsSeededUser, type AuthContext } from "../helpers/auth.ts";

const apiUrl = process.env.API_URL ?? "http://localhost:3000";

type Credentials = { email: string; password: string };
export type Actor = { auth: AuthContext; credentials: Credentials; userId: string };

/**
 * One tenant with Assets, People and Tasks enabled, a manager (owner) and a member who may look
 * equipment up and see their own items.
 */
export async function assetsFixture(request: APIRequestContext) {
  const seeded = await seedTestData();
  if (!seeded) {
    throw new Error("Test data could not be seeded");
  }
  const tenantId = seeded.tenant.id;
  const workspaceId = seeded.workspace.id;
  const manager = await loginAsSeededUser(request, seeded);
  const prisma = getPrisma();

  // Assets ships disabled. Enabling apps needs a host administrator, so the opt-in is seeded.
  await prisma.tenantFeatureOverride.create({
    data: {
      tenantId,
      featureKey: "app.assets.enabled",
      valueJson: JSON.stringify(true),
      updatedBy: seeded.user.id,
    },
  });
  await prisma.tenantAppInstall.createMany({
    data: ["people", "tasks", "assets"].map((appId) => ({
      tenantId,
      appId,
      enabled: true,
      installedVersion: "1.0.0",
      enabledByUserId: seeded.user.id,
      enabledAt: new Date(),
    })),
  });

  const role = await prisma.role.create({ data: { tenantId, name: "Equipment lookup" } });
  await prisma.rolePermissionGrant.createMany({
    data: ["assets.equipment.read", "assets.self.read"].map((permissionKey) => ({
      tenantId,
      roleId: role.id,
      permissionKey,
      effect: "ALLOW" as const,
    })),
  });
  const { passwordHash } = await prisma.user.findUniqueOrThrow({ where: { id: seeded.user.id } });
  const email = `${randomUUID()}@example.invalid`;
  const user = await prisma.user.create({
    data: { email, name: "Lookup member", passwordHash, status: "ACTIVE" },
  });
  await prisma.membership.create({ data: { tenantId, userId: user.id, roleId: role.id } });
  await prisma.workspaceMembership.create({
    data: { workspaceId, userId: user.id, role: "MEMBER", status: "ACTIVE" },
  });

  async function post(path: string, data: Record<string, unknown>) {
    const response = await request.fetch(`${apiUrl}${path}`, {
      method: "POST",
      headers: { ...buildAuthHeaders(manager), "X-Idempotency-Key": randomUUID() },
      data,
    });
    expect(response.status(), await response.text()).toBe(201);
    return (await response.json()) as { id: string; version: number };
  }
  const register = (data: Record<string, unknown>) => post("/assets/equipment", data);
  const addStaff = async (displayName: string, accountId: string | null = null) =>
    (await post("/people/staff", { displayName, accountId })).id;
  const archiveStaff = (staffId: string) =>
    post(`/people/staff/${staffId}/archive`, { version: 1 });
  const assign = (equipmentId: string, staffId: string, overrides: object = {}) =>
    post(`/assets/equipment/${equipmentId}/custody`, {
      staffId,
      assignedAt: new Date().toISOString(),
      condition: "GOOD",
      ...overrides,
    });

  return {
    manager: { auth: manager, credentials: seeded.user, userId: seeded.user.id } satisfies Actor,
    viewer: {
      auth: manager,
      credentials: { email, password: seeded.user.password },
      userId: user.id,
    } satisfies Actor,
    register,
    addStaff,
    archiveStaff,
    assign,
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
