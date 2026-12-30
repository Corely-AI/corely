import { randomUUID } from "node:crypto";
import { SupportTicketDetailSchema } from "@corely/contracts";
import { expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { seedTestData, type TestData } from "../../utils/testData.ts";
import { getPrisma } from "../directory/helpers/db.ts";
import { buildAuthHeaders, loginAsSeededUser, type AuthContext } from "../helpers/auth.ts";

const apiUrl = process.env.API_URL ?? "http://localhost:3000";
const requesterPermissions = ["helpdesk.own.read", "helpdesk.own.submit"];

type Credentials = { email: string; password: string };
export type Actor = { auth: AuthContext; credentials: Credentials; userId: string };

/** One tenant with a support agent (the owner) and employees who only have their own tickets. */
export async function helpdeskFixture(request: APIRequestContext, preseeded?: TestData) {
  const seeded = preseeded ?? (await seedTestData());
  if (!seeded) {
    throw new Error("Test data could not be seeded");
  }
  const { tenant, workspace, user: seededUser } = seeded;
  const tenantId = tenant.id;
  const workspaceId = workspace.id;
  const agent = await loginAsSeededUser(request, seeded);
  const prisma = getPrisma();

  async function call(
    auth: AuthContext,
    method: "GET" | "POST" | "PUT",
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

  // Helpdesk ships disabled. Enabling apps needs a host administrator, so the opt-in is seeded.
  await prisma.tenantFeatureOverride.createMany({
    skipDuplicates: true,
    data: {
      tenantId,
      featureKey: "app.helpdesk.enabled",
      valueJson: JSON.stringify(true),
      updatedBy: seeded.user.id,
    },
  });
  await prisma.tenantAppInstall.createMany({
    skipDuplicates: true,
    data: {
      tenantId,
      appId: "helpdesk",
      enabled: true,
      installedVersion: "1.0.0",
      enabledByUserId: seeded.user.id,
      enabledAt: new Date(),
    },
  });

  const role = await prisma.role.create({
    data: { tenantId, name: preseeded ? `Employee ${randomUUID()}` : "Employee" },
  });
  await prisma.rolePermissionGrant.createMany({
    data: requesterPermissions.map((permissionKey) => ({
      tenantId,
      roleId: role.id,
      permissionKey,
      effect: "ALLOW" as const,
    })),
  });
  const { passwordHash } = await prisma.user.findUniqueOrThrow({ where: { id: seeded.user.id } });

  async function addEmployee(displayName: string): Promise<Actor> {
    const email = `${randomUUID()}@example.invalid`;
    const user = await prisma.user.create({
      data: { email, name: displayName, passwordHash, status: "ACTIVE" },
    });
    await prisma.membership.create({ data: { tenantId, userId: user.id, roleId: role.id } });
    await prisma.workspaceMembership.create({
      data: { workspaceId, userId: user.id, role: "MEMBER", status: "ACTIVE" },
    });
    const auth = await loginAsSeededUser(request, {
      tenant,
      workspace,
      user: { ...seededUser, id: user.id, email },
    });
    return { auth, userId: user.id, credentials: { email, password: seededUser.password } };
  }

  async function submit(actor: Actor, title: string, description: string, category = "ACCESS") {
    const { status, body } = await call(actor.auth, "POST", "/support/tickets", {
      category,
      title,
      description,
      idempotencyKey: randomUUID(),
    });
    expect(status, JSON.stringify(body)).toBeLessThan(300);
    return SupportTicketDetailSchema.parse(body).ticket;
  }

  return {
    agent: { auth: agent, credentials: seeded.user, userId: seeded.user.id } satisfies Actor,
    call,
    addEmployee,
    submit,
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
    (lng) => localStorage.setItem("Corely One ERP-language", lng),
    language
  );
  const page = await context.newPage();
  await page.goto("/auth/login");
  const email = page.locator('input[type="email"]');
  await expect(email).toBeVisible({ timeout: 30_000 });
  await email.fill(actor.credentials.email);
  await page.locator('input[type="password"]').fill(actor.credentials.password);
  await page.locator('button[type="submit"]').click();
  await expect(page).not.toHaveURL(/\/auth\/login/);
  return page;
}
