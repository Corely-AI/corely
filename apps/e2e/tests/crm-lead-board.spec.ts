import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
import type { LeadDto } from "@corely/contracts";

const apiUrl = process.env.API_URL ?? "http://localhost:3000";

test("moves inquiries through the signed-in Lead board and reconciles stale changes", async ({
  page,
  request,
  testData,
  hostAdminData,
}, testInfo) => {
  const hostLogin = await request.post(`${apiUrl}/auth/login`, {
    data: { email: hostAdminData.user.email, password: hostAdminData.user.password },
  });
  expect(hostLogin.ok()).toBe(true);
  const host = (await hostLogin.json()) as { accessToken: string };
  const enabled = await request.patch(`${apiUrl}/platform/tenants/${testData.tenant.id}/apps/crm`, {
    headers: { Authorization: `Bearer ${host.accessToken}` },
    data: { enabled: true },
  });
  expect(enabled.ok()).toBe(true);

  await page.goto(`/auth/login?tenant=${encodeURIComponent(testData.tenant.id)}`);
  await page.locator(selectors.auth.loginEmailInput).fill(testData.user.email);
  await page.locator(selectors.auth.loginPasswordInput).fill(testData.user.password);
  await page.locator(selectors.auth.loginSubmitButton).click();
  await page.waitForURL("**/dashboard");
  const headers = await page.evaluate(() => ({
    Authorization: `Bearer ${localStorage.getItem("accessToken")}`,
    "X-Workspace-Id": localStorage.getItem("corely-active-workspace") ?? "",
  }));
  async function createLead(title: string, companyName: string) {
    const response = await request.post(`${apiUrl}/crm/leads`, {
      headers,
      data: { title, companyName },
    });
    expect(response.ok()).toBe(true);
    return ((await response.json()) as { lead: LeadDto }).lead;
  }

  const website = await createLead("Website inquiry", "Canal Books");
  const renewal = await createLead("Renewal inquiry", "Canal Books");
  const closed = await createLead("Closed inquiry", "Harbor Studio");
  const closing = await request.post(`${apiUrl}/crm/leads/${closed.id}/status`, {
    headers,
    data: { expectedStatus: "NEW", status: "DISQUALIFIED" },
  });
  expect(closing.ok()).toBe(true);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/crm/leads");
  await expect(page.getByTestId("crm-leads-list")).toBeVisible({ timeout: 20000 });
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await expect(page).toHaveURL(/view=board/);
  const column = (status: LeadDto["status"]) => page.getByTestId(`crm-lead-board-column-${status}`);
  const card = (lead: LeadDto) => page.getByTestId(`crm-lead-board-card-${lead.id}`);
  await expect(column("NEW").getByRole("link")).toHaveCount(2);
  await expect(card(closed)).toHaveCount(0);
  const showClosed = page.getByRole("checkbox", { name: "Show closed leads" });
  await showClosed.click();
  await expect(showClosed).toBeChecked();
  await expect(column("DISQUALIFIED").getByRole("link", { name: closed.title! })).toBeVisible();
  await showClosed.click();
  await expect(showClosed).not.toBeChecked();

  const handle = card(website).getByRole("button", { name: "Drag Website inquiry" });
  await handle.scrollIntoViewIfNeeded();
  const origin = await handle.boundingBox();
  const destination = await column("CONTACTED").boundingBox();
  if (!origin || !destination)
    throw new Error("Could not locate the lead drag handle and destination");
  await page.mouse.move(origin.x + origin.width / 2, origin.y + origin.height / 2);
  await page.mouse.down();
  await page.mouse.move(destination.x + destination.width / 2, destination.y + 35, { steps: 20 });
  await expect(column("CONTACTED")).toHaveClass(/border-primary/);
  await page.mouse.up();
  await expect(column("CONTACTED").getByRole("link", { name: website.title! })).toBeVisible();
  await expect(column("NEW").getByRole("link", { name: renewal.title! })).toBeVisible();
  await expect(handle).toBeVisible();
  await handle.focus();
  await page.keyboard.press("Space");
  await expect(handle).toHaveAttribute("aria-pressed", "true");
  await expect(column("CONTACTED")).toHaveClass(/border-primary/);
  await page.keyboard.press("ArrowRight");
  await expect(column("CONNECTED")).toHaveClass(/border-primary/);
  await page.keyboard.press("Space");
  await expect(column("CONNECTED").getByRole("link", { name: website.title! })).toBeVisible();
  await expect(handle).toBeVisible();
  await page.reload();
  await expect(column("CONNECTED").getByRole("link", { name: website.title! })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("lead-board-signed-in-desktop.png"),
    animations: "disabled",
  });

  const otherUpdate = await request.post(`${apiUrl}/crm/leads/${renewal.id}/status`, {
    headers,
    data: { expectedStatus: "NEW", status: "CONTACTED" },
  });
  expect(otherUpdate.ok()).toBe(true);
  await card(renewal).getByLabel("Move to status").selectOption("QUALIFIED");
  await expect(column("CONTACTED").getByRole("link", { name: renewal.title! })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText(/status changed/i);

  await card(website).getByRole("link").click();
  await expect(page.getByTestId("crm-lead-detail-page")).toBeVisible();
  await page.getByRole("link", { name: "Leads", exact: true }).last().click();
  await expect(page).toHaveURL(/view=board/);
  await expect(card(website)).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await card(renewal).getByLabel("Move to status").selectOption("QUALIFIED");
  await expect(column("QUALIFIED").getByRole("link", { name: renewal.title! })).toBeAttached();
  await expect(card(renewal).getByLabel("Move to status")).toBeEnabled();
  await card(renewal).scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("lead-board-signed-in-phone.png"),
    animations: "disabled",
  });
});
