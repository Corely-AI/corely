import { randomUUID } from "node:crypto";
import { CustomerSupportDetailSchema, CustomerSupportPermissions } from "@corely/contracts";
import { expect, test } from "@playwright/test";
import { getPrisma } from "../directory/helpers/db.ts";
import { helpdeskFixture, openAs } from "./helpdesk-fixture.ts";

const queue = "/support/customers";
const tickets = `${queue}/tickets`;
const title = "Sample report loads a blank page";

test("workspace opts in and an operator handles customer questions independently of IT", async ({
  browser,
  request,
  baseURL,
}, testInfo) => {
  const configuredDb = process.env.DATABASE_URL;
  const configuredApi = process.env.API_URL;
  if (!configuredDb || !configuredApi || !baseURL) {
    throw new Error("Set explicit local DATABASE_URL and API_URL for customer support E2E");
  }
  const database = new URL(configuredDb);
  const api = new URL(configuredApi);
  const web = new URL(baseURL);
  const loopback = ["localhost", "127.0.0.1", "[::1]"];
  if (
    !loopback.includes(database.hostname) ||
    !loopback.includes(api.hostname) ||
    !loopback.includes(web.hostname) ||
    !/^\/helpdesk_test_[a-z0-9_]+$/.test(database.pathname)
  ) {
    throw new Error(
      "Customer support E2E requires a loopback API and local helpdesk_test_* database"
    );
  }

  const fixture = await helpdeskFixture(request);
  const { agent, call } = fixture;
  const operator = await fixture.addEmployee("Demo Support Operator");
  const prisma = getPrisma();
  const membership = await prisma.membership.findFirstOrThrow({
    where: { userId: operator.userId, tenantId: agent.auth.tenantId },
  });
  const employeeRole = membership.roleId;
  // The tenant role can work customer support and still lacks the separate IT queue grant.
  await prisma.rolePermissionGrant.createMany({
    data: Object.values(CustomerSupportPermissions).map((permissionKey) => ({
      tenantId: agent.auth.tenantId,
      roleId: employeeRole,
      permissionKey,
      effect: "ALLOW" as const,
    })),
  });
  expect((await call(operator.auth, "GET", tickets)).status).toBe(403);
  expect((await call(operator.auth, "GET", "/support/tickets?view=queue")).status).toBe(403);

  const adminPage = await openAs(browser, agent, { width: 1440, height: 900 });
  await adminPage.goto("/settings/workspace");
  await expect(adminPage.getByRole("region", { name: "Customer support email" })).toBeVisible();
  await adminPage.getByRole("link", { name: "Customer support settings", exact: true }).click();
  await expect(
    adminPage.getByRole("checkbox", { name: "Enable customer support" })
  ).not.toBeChecked();
  await expect(
    adminPage.getByRole("navigation").getByRole("link", { name: "IT support", exact: true })
  ).toBeVisible();
  const customerMenu = adminPage
    .getByRole("navigation")
    .getByRole("link", { name: "Customer support", exact: true });
  await expect(customerMenu).toHaveCount(0);
  await adminPage.getByRole("checkbox", { name: "Enable customer support" }).check();
  await adminPage.getByLabel("First-response target (hours)").fill("8");
  await adminPage.getByLabel("Reviewers").selectOption(operator.userId);
  const [settingsResponse] = await Promise.all([
    adminPage.waitForResponse(
      (response) =>
        new URL(response.url()).pathname.endsWith(`${queue}/settings`) &&
        response.request().method() === "PUT"
    ),
    adminPage.getByRole("button", { name: "Save", exact: true }).click(),
  ]);
  expect(settingsResponse.status(), await settingsResponse.text()).toBe(200);
  await expect(adminPage.getByRole("status").filter({ hasText: "Settings saved." })).toBeVisible();
  await expect(customerMenu).toBeVisible();
  await adminPage.getByRole("checkbox", { name: "Enable customer support" }).uncheck();
  await adminPage.getByRole("button", { name: "Save", exact: true }).click();
  await expect(adminPage.getByRole("status").filter({ hasText: "Settings saved." })).toBeVisible();
  await expect(customerMenu).toHaveCount(0);
  await adminPage.screenshot({
    path: testInfo.outputPath("customer-settings-disabled-desktop.jpg"),
    type: "jpeg",
    quality: 82,
    animations: "disabled",
  });
  await adminPage.getByRole("checkbox", { name: "Enable customer support" }).check();
  await adminPage.getByRole("button", { name: "Save", exact: true }).click();
  await expect(adminPage.getByRole("status").filter({ hasText: "Settings saved." })).toBeVisible();
  await expect(customerMenu).toBeVisible();
  await adminPage.context().close();

  const desktop = await openAs(browser, operator, { width: 1440, height: 900 });
  await desktop.goto(queue);
  await expect(desktop.getByText("No customer conversations")).toBeVisible();
  await desktop.getByRole("link", { name: "Log a question" }).click();
  await desktop.getByLabel("Customer email").fill("demo-customer@example.invalid");
  await desktop.getByLabel("Customer name (optional)").fill("Demo Customer");
  await desktop.getByLabel("Subject").fill(title);
  await desktop
    .getByLabel("Customer question", { exact: true })
    .fill("The synthetic report is blank after choosing the sample period.");
  await desktop.getByRole("button", { name: "Log a question" }).click();
  await expect(desktop.getByRole("heading", { name: title })).toBeVisible();
  expect(await desktop.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    1440
  );
  const detailPath = new URL(desktop.url()).pathname;
  const id = detailPath.split("/").at(-1)!;
  await desktop.getByLabel("Assigned operator").selectOption(operator.userId);
  await expect(desktop.getByLabel("Assigned operator")).toHaveValue(operator.userId);
  await desktop.getByLabel("Priority", { exact: true }).selectOption("HIGH");
  await expect(desktop.getByLabel("Priority", { exact: true })).toHaveValue("HIGH");
  await desktop.getByLabel("Conversation status").selectOption("IN_PROGRESS");
  await expect(desktop.getByLabel("Conversation status")).toHaveValue("IN_PROGRESS");

  await desktop.getByRole("link", { name: "Customer queue" }).click();
  await expect(desktop.getByRole("link", { name: title })).toBeVisible();
  await desktop.getByLabel("Search title and description").fill("sample report");
  const [searchResponse] = await Promise.all([
    desktop.waitForResponse(
      (response) =>
        new URL(response.url()).pathname.endsWith(tickets) &&
        new URL(response.url()).searchParams.get("q") === "sample report"
    ),
    desktop.getByRole("button", { name: "Search" }).click(),
  ]);
  expect(searchResponse.ok()).toBe(true);
  await expect(desktop.getByRole("link", { name: title })).toBeVisible();
  await desktop.screenshot({
    path: testInfo.outputPath("customer-queue-desktop.jpg"),
    type: "jpeg",
    quality: 82,
    animations: "disabled",
  });

  const narrow = desktop;
  await narrow.setViewportSize({ width: 390, height: 844 });
  await narrow.goto(detailPath);
  await expect(narrow.getByRole("heading", { name: title })).toBeVisible();
  const version = CustomerSupportDetailSchema.parse(
    (await call(operator.auth, "GET", `${tickets}/${id}`)).body
  ).ticket.version;
  await narrow
    .getByLabel("Private note", { exact: true })
    .fill("Confirm the sample period before replying.");
  expect(
    (
      await call(operator.auth, "POST", `${tickets}/${id}/commands`, {
        action: "priority",
        priority: "URGENT",
        version,
      })
    ).status
  ).toBe(200);
  await narrow.getByLabel("Private note", { exact: true }).press("Tab");
  await expect(narrow.getByRole("button", { name: "Add note" })).toBeFocused();
  await narrow.getByRole("button", { name: "Add note" }).press("Enter");
  await expect(narrow.getByRole("alert")).toContainText(/changed/i);
  await expect(narrow.getByLabel("Private note", { exact: true })).toHaveValue(
    "Confirm the sample period before replying."
  );
  await expect(narrow.getByLabel("Priority", { exact: true })).toHaveValue("URGENT");
  expect(await narrow.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    390
  );
  await narrow.screenshot({
    path: testInfo.outputPath("customer-stale-note-phone.jpg"),
    type: "jpeg",
    quality: 82,
    animations: "disabled",
    fullPage: true,
  });
  await narrow.getByRole("button", { name: "Add note" }).click();
  await expect(narrow.getByText("Confirm the sample period before replying.")).toBeVisible();
  await narrow.getByLabel("Conversation status").selectOption("WAITING");
  await expect(narrow.getByText("Waiting for customer", { exact: true }).first()).toBeVisible();
  await narrow.getByLabel("Conversation status").selectOption("RESOLVED");
  await expect(narrow.getByLabel("Conversation status")).toHaveValue("RESOLVED");
  await narrow.getByLabel("Conversation status").selectOption("REOPENED");
  await expect(narrow.getByLabel("Conversation status")).toHaveValue("REOPENED");

  const legalEntity = await prisma.workspace.findUniqueOrThrow({
    where: { id: agent.auth.workspaceId },
    select: { legalEntityId: true },
  });
  const otherWorkspace = await prisma.workspace.create({
    data: {
      tenantId: agent.auth.tenantId,
      legalEntityId: legalEntity.legalEntityId,
      name: "Synthetic secondary workspace",
      onboardingStatus: "DONE",
      memberships: {
        create: [
          { userId: agent.userId, role: "OWNER", status: "ACTIVE" },
          { userId: operator.userId, role: "MEMBER", status: "ACTIVE" },
        ],
      },
    },
  });
  const otherOperator = { ...operator.auth, workspaceId: otherWorkspace.id };
  const otherAdmin = { ...agent.auth, workspaceId: otherWorkspace.id };
  expect((await call(otherOperator, "GET", tickets)).status).toBe(403);
  const otherSettings = await call(otherAdmin, "PUT", `${queue}/settings`, {
    enabled: true,
    reviewerUserIds: [],
    responseTargetHours: 24,
  });
  expect(otherSettings.status).toBe(200);
  expect((await call(otherOperator, "GET", `${tickets}?q=sample`)).body).toMatchObject({
    items: [],
    total: 0,
  });
  expect((await call(otherOperator, "GET", `${tickets}/${id}`)).status).toBe(404);
  expect((await call(agent.auth, "GET", `/support/tickets/${id}`)).status).toBe(404);

  await prisma.rolePermissionGrant.deleteMany({
    where: {
      tenantId: agent.auth.tenantId,
      roleId: employeeRole,
      permissionKey: CustomerSupportPermissions.manage,
    },
  });
  expect((await call(operator.auth, "GET", `${tickets}?q=sample`)).status).toBe(403);
  expect((await call(operator.auth, "GET", `${tickets}/${id}`)).status).toBe(403);
  expect(
    (await call(operator.auth, "GET", `${tickets}/${id}/attachments/${randomUUID()}/download`))
      .status
  ).toBe(403);
  expect(
    (
      await call(operator.auth, "POST", `${tickets}/${id}/notes`, {
        body: "Cannot write after revocation",
        version,
        idempotencyKey: randomUUID(),
      })
    ).status
  ).toBe(403);
  await narrow.reload();
  await expect(narrow.getByText("You do not have access to customer support.")).toBeVisible();
  await expect(narrow.getByText("Demo Customer")).toHaveCount(0);

  const it = await fixture.submit(
    operator,
    "Synthetic IT request",
    "Use the existing IT request path."
  );
  expect(it.title).toBe("Synthetic IT request");
  await expect(narrow.getByText(title)).toHaveCount(0);
  await narrow.context().close();
});
