import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect, test, type Page } from "@playwright/test";

const fixture = "http://127.0.0.1:55999/fixture/";
const approval = "Thanks for reporting this. The synthetic incident is resolved.";
const followUp = "That worked. Thank you from the test device.";

const narrow = process.env.HELPDESK_MOBILE_REFERENCE_NARROW === "true";
const testName =
  "signed-in customer can return for a reviewed reply and replay an offline follow-up";

async function journey(page: Page, remote: boolean) {
  const control = process.env.HELPDESK_MOBILE_REFERENCE_CONTROL_KEY;
  if (!control) throw new Error("Start the isolated mobile reference fixture first");
  const context = page.context();
  const evidence = process.env.HELPDESK_MOBILE_REFERENCE_EVIDENCE;
  const capture = async (label: string) => {
    if (!evidence) return;
    await mkdir(evidence, { recursive: true });
    const surface = remote ? "android" : narrow ? "narrow" : "desktop";
    await page.screenshot({
      path: join(evidence, surface + "-" + label + ".jpg"),
      type: "jpeg",
      quality: 75,
      fullPage: true,
    });
  };

  try {
    await context.clearCookies();
    await page.goto(fixture);
    await expect(page.getByRole("link", { name: "Email support" })).toHaveAttribute(
      "href",
      "mailto:support@example.invalid"
    );
    await page.getByRole("button", { name: "Sign in as Demo A" }).click();
    await page.getByRole("button", { name: "New question" }).click();
    await expect(page.getByLabel("Message", { exact: true })).toBeEnabled();

    const start = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url() === new URL("/public/support-mobile/synthetic/threads", fixture).href
    );
    const opening = "Synthetic fixture: my recent activity does not appear.";
    await page.getByLabel("Message", { exact: true }).fill(opening);
    await page.getByRole("button", { name: "Send message" }).click();
    const createdResponse = await start;
    expect(createdResponse.ok()).toBe(true);
    const created = (await createdResponse.json()) as { thread: { id: string; version: number } };
    await expect(page.getByText(opening, { exact: true }).last()).toBeVisible();

    const reviewed = await fetch(new URL("review", fixture), {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-reference-control": control },
      body: JSON.stringify({
        threadId: created.thread.id,
        reply: { idempotencyKey: randomUUID(), version: created.thread.version, body: approval },
      }),
    });
    expect(reviewed.status).toBe(204);

    await page.reload();
    await page.locator('[data-thread-id="' + created.thread.id + '"]').click();
    await expect(page.getByText(approval, { exact: true })).toBeVisible();
    await capture("approved-reply");

    await context.setOffline(true);
    await page.getByLabel("Message", { exact: true }).fill(followUp);
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByRole("status")).toContainText("Saved messages can be retried");
    await expect(page.getByRole("button", { name: "Retry saved messages" })).toBeVisible();
    await capture("offline-queue");

    await context.setOffline(false);
    await page.getByRole("button", { name: "Retry saved messages" }).click();
    await expect(page.getByText(followUp, { exact: true })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Retry saved messages" })).toBeHidden();
    await capture("follow-up");

    await page.getByRole("button", { name: "Sign out" }).click();
    await page.getByRole("button", { name: "Sign in as Demo B" }).click();
    await expect(page.getByText("No conversations yet.")).toBeVisible();
    await expect(page.getByText(approval, { exact: true })).toBeHidden();
    await expect(page.getByText(followUp, { exact: true })).toBeHidden();
    await page.getByRole("button", { name: "Sign out" }).click();
  } finally {
    if (!page.isClosed()) await context.setOffline(false);
  }
}

if (process.env.HELPDESK_MOBILE_REFERENCE_ANDROID_CDP === "true") {
  test(testName, async () => {
    const browser = await chromium.connectOverCDP("http://127.0.0.1:55997");
    try {
      const page = browser.contexts()[0]?.pages()[0];
      if (!page) throw new Error("Open an Android Chrome tab before starting the device test");
      await journey(page, true);
    } finally {
      if (browser.isConnected()) await browser.close();
    }
  });
} else {
  test.use({
    channel: "chrome",
    viewport: narrow ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    hasTouch: narrow,
    isMobile: narrow,
  });
  test(testName, async ({ page }) => {
    await journey(page, false);
  });
}
