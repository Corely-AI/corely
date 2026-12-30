import { createHmac, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type APIRequestContext, type Locator } from "@playwright/test";
import { buildAuthHeaders } from "../helpers/auth";
import { helpdeskFixture, openAs } from "./helpdesk-fixture";

const api = process.env.API_URL;
const database = process.env.DATABASE_URL;
const signingKey = process.env.SUPPORT_EMAIL_E2E_SECRET_BASE64;
const evidence = process.env.SUPPORT_EMAIL_E2E_EVIDENCE_DIR;
const localhost = new Set(["127.0.0.1", "localhost"]);

function verifyTestTargets(baseURL: string | undefined) {
  if (
    !api ||
    !baseURL ||
    !database ||
    !signingKey ||
    !localhost.has(new URL(api).hostname) ||
    !localhost.has(new URL(baseURL).hostname) ||
    !localhost.has(new URL(database).hostname) ||
    !/^\/corely_988_test(?:_\w+)?$/.test(new URL(database).pathname)
  ) {
    throw new Error(
      "Support email E2E requires an explicit local API, a disposable corely_988_test database and a synthetic signing secret"
    );
  }
}

async function deliver(request: APIRequestContext, to: string, subject: string, valid: boolean) {
  const id = randomUUID();
  const timestamp = String(Math.floor(Date.now() / 1000));
  const payload = JSON.stringify({
    type: "email.received",
    data: { email_id: id, to: [to], subject, attachments: [] },
  });
  const signature = createHmac("sha256", Buffer.from(signingKey!, "base64"))
    .update(`${id}.${timestamp}.${payload}`)
    .digest("base64");
  return request.post(`${api}/support-email/resend`, {
    headers: {
      "Content-Type": "application/json",
      "svix-id": id,
      "svix-timestamp": timestamp,
      "svix-signature": valid ? `v1,${signature}` : "v1,invalid",
    },
    data: payload,
  });
}

async function capture(card: Locator, name: string) {
  if (evidence) {
    await mkdir(evidence, { recursive: true });
    await card.screenshot({ path: join(evidence, `${name}.png`) });
  }
}

test.describe("workspace support email address", () => {
  test.use({ actionTimeout: 30_000 });
  test.skip(!signingKey, "Setup test requires a locally signed Resend fixture");
  test.beforeEach(({ baseURL }) => verifyTestTargets(baseURL));

  test("admin enables and verifies an address, rotates it, and pauses and resumes it", async ({
    browser,
    request,
  }) => {
    const fixture = await helpdeskFixture(request);
    const member = await fixture.addEmployee("Synthetic support member");
    const memberHeaders = buildAuthHeaders(member.auth);
    expect(
      (await request.get(`${api}/support-email/settings`, { headers: memberHeaders })).status()
    ).toBe(403);
    expect(
      (
        await request.patch(`${api}/support-email/settings`, {
          headers: memberHeaders,
          data: { action: "enable", expectedRevision: 0 },
        })
      ).status()
    ).toBe(403);

    const page = await openAs(browser, fixture.agent, { width: 1440, height: 1000 });
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/settings/workspace");
    const card = page.getByRole("region", { name: "Customer support email" });
    const enable = card.getByRole("button", { name: "Enable receiving" });
    await expect(enable).toBeEnabled({ timeout: 30_000 });
    await enable.click();
    const addressField = card.getByRole("textbox", { name: "Receiving address" });
    await expect(addressField).toHaveValue(/^support-[0-9a-f]{32}@inbound\.corely\.one$/);
    const address = await addressField.inputValue();
    await card.getByRole("button", { name: "Copy address" }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(address);
    await card.getByRole("button", { name: "Start setup test" }).click();

    const subjectField = card.getByRole("textbox", { name: "Test subject" });
    await expect(subjectField).toBeVisible();
    const subject = await subjectField.inputValue();
    expect((await deliver(request, address, subject, false)).status()).toBe(401);
    expect((await deliver(request, address, subject, true)).status()).toBe(204);
    await card.getByRole("button", { name: "Refresh test result" }).click();
    await expect(card.getByText("Last successful test")).toBeVisible();
    await capture(card, "desktop-verified");

    const rotate = card.getByRole("button", { name: "Rotate address" });
    await rotate.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(rotate).toBeFocused();
    await expect(addressField).toHaveValue(address);
    await rotate.click();
    await dialog.getByRole("button", { name: "Rotate address" }).click();
    await expect(addressField).not.toHaveValue(address);
    const replacement = await addressField.inputValue();
    await expect(card.getByText("No successful test for this address.")).toBeVisible();
    await card.getByRole("button", { name: "Pause receiving" }).click();
    await expect(card.getByText("Receiving paused")).toBeVisible();
    await expect(addressField).toHaveCount(0);
    await card.getByRole("button", { name: "Enable receiving" }).click();
    await expect(addressField).toHaveValue(replacement);
    await page.context().close();
  });

  test("narrow settings recover from a failed update and show the pending test", async ({
    browser,
    request,
  }) => {
    const fixture = await helpdeskFixture(request);
    const page = await openAs(browser, fixture.agent, { width: 390, height: 844 });
    await page.route("**/support-email/settings", async (route) => {
      if (route.request().method() === "PATCH") {
        await route.fulfill({ status: 500, json: { message: "Synthetic update failure" } });
      } else {
        await route.continue();
      }
    });
    await page.goto("/settings/workspace");
    const card = page.getByRole("region", { name: "Customer support email" });
    const enable = card.getByRole("button", { name: "Enable receiving" });
    await expect(enable).toBeEnabled({ timeout: 30_000 });
    await enable.click();
    await expect(card.getByRole("alert")).toContainText("The update could not be saved");
    await capture(card, "phone-update-recovery");
    await page.unroute("**/support-email/settings");
    await card.getByRole("button", { name: "Enable receiving" }).click();
    await card.getByRole("button", { name: "Start setup test" }).click();
    const subjectField = card.getByRole("textbox", { name: "Test subject" });
    await expect(subjectField).toBeVisible();
    expect(await card.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(
      await subjectField.evaluate((element) => element.scrollHeight <= element.clientHeight)
    ).toBe(true);
    if (evidence) {
      await page.setViewportSize({ width: 390, height: 1100 });
    }
    await capture(card, "phone-pending-test");
    await page.context().close();
  });
});
