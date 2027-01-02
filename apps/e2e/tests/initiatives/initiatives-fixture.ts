import { randomUUID } from "node:crypto";
import { expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { seedTestData } from "../../utils/testData.ts";
import { getPrisma } from "../directory/helpers/db.ts";
import { buildAuthHeaders, loginAsSeededUser } from "../helpers/auth.ts";

const apiUrl = process.env.API_URL ?? "http://localhost:3000";
const apps = ["people", "tasks", "initiatives", "ai-copilot"];

export type Credentials = { email: string; password: string };

/**
 * One tenant with Initiatives, People, Tasks and the assistant enabled, a manager (owner role) and a member who
 * may open initiatives and work on their own tasks. Both are linked to staff profiles.
 */
export async function initiativesFixture(request: APIRequestContext) {
  const seeded = await seedTestData();
  if (!seeded) {
    throw new Error("Test data could not be seeded");
  }
  const tenantId = seeded.tenant.id;
  const auth = await loginAsSeededUser(request, seeded);
  const prisma = getPrisma();

  // These ship disabled. Enabling apps needs a host administrator, so it is seeded.
  await prisma.tenantFeatureOverride.createMany({
    data: ["initiatives", "ai-copilot"].map((appId) => ({
      tenantId,
      featureKey: `app.${appId}.enabled`,
      valueJson: JSON.stringify(true),
      updatedBy: seeded.user.id,
    })),
  });
  await prisma.tenantAppInstall.createMany({
    data: apps.map((appId) => ({
      tenantId,
      appId,
      enabled: true,
      installedVersion: "1.0.0",
      enabledByUserId: seeded.user.id,
      enabledAt: new Date(),
    })),
  });

  const role = await prisma.role.create({ data: { tenantId, name: "Initiative member" } });
  await prisma.rolePermissionGrant.createMany({
    data: ["initiatives.read", "tasks.read", "tasks.own.update"].map((permissionKey) => ({
      tenantId,
      roleId: role.id,
      permissionKey,
      effect: "ALLOW" as const,
    })),
  });
  const { passwordHash } = await prisma.user.findUniqueOrThrow({ where: { id: seeded.user.id } });
  const email = `${randomUUID()}@example.invalid`;
  const user = await prisma.user.create({
    data: { email, name: "Mila Member", passwordHash, status: "ACTIVE" },
  });
  await prisma.membership.create({ data: { tenantId, userId: user.id, roleId: role.id } });
  await prisma.workspaceMembership.create({
    data: { workspaceId: seeded.workspace.id, userId: user.id, role: "MEMBER", status: "ACTIVE" },
  });

  async function post<T = { id: string; version: number }>(path: string, data: object): Promise<T> {
    const response = await request.fetch(`${apiUrl}${path}`, {
      method: "POST",
      headers: { ...buildAuthHeaders(auth), "X-Idempotency-Key": randomUUID() },
      data,
    });
    expect(response.status(), await response.text()).toBe(201);
    return (await response.json()) as T;
  }
  const addStaff = async (displayName: string, accountId: string | null = null) =>
    (await post("/people/staff", { displayName, accountId })).id;

  return {
    manager: seeded.user as Credentials,
    member: { email, password: seeded.user.password } satisfies Credentials,
    ownerStaffId: await addStaff("Olivia Owner", seeded.user.id),
    memberStaffId: await addStaff("Mila Member", user.id),
    post,
    create: (data: object) => post("/initiatives", data),
  };
}

/** Signs in through the Backoffice form in a separate browser context. */
export async function openAs(
  browser: Browser,
  credentials: Credentials,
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
  await page.getByTestId("login-email").fill(credentials.email, { timeout: 90_000 });
  await page.getByTestId("login-password").fill(credentials.password);
  await page.getByTestId("login-submit").click();
  await expect(page).not.toHaveURL(/\/auth\/login/);
  return page;
}
