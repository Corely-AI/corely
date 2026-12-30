import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { _android, expect, test, type Page } from "@playwright/test";

const fixture = "http://127.0.0.1:55999/fixture/";
const approval = "Thanks for reporting this. The synthetic incident is resolved.";
const followUp = "That worked. Thank you from the test device.";

const narrow = process.env.HELPDESK_MOBILE_REFERENCE_NARROW === "true";
const testName =
  "signed-in customer can return for a reviewed reply and replay an offline follow-up";

async function verifyReferencePagination(page: Page) {
  const pattern = "**/public/support-mobile/synthetic/threads**";
  const createdAt = "2026-01-01T10:00:00.000Z";
  const thread = (index: number) => ({
    id: index.toString(16).padStart(64, "0"),
    version: 1,
    status: "OPEN",
    createdAt,
    updatedAt: createdAt,
  });
  const reply = "Synthetic reply on the second message page.";
  const target = thread(21);
  const targetRequests: string[] = [];
  await page.route(pattern, async (route) => {
    const url = new URL(route.request().url());
    const after = url.searchParams.get("after");
    if (url.pathname.endsWith("/threads")) {
      await route.fulfill({
        json:
          after === "20"
            ? { threads: [target], nextAfter: null }
            : {
                threads: Array.from({ length: 20 }, (_, index) => thread(index + 1)),
                nextAfter: 20,
              },
      });
    } else if (url.pathname.endsWith("/" + target.id)) {
      targetRequests.push(after ?? "first");
      const message = (index: number) => ({
        id: thread(index).id,
        direction: index === 21 ? "OUTBOUND" : "INBOUND",
        body: index === 21 ? reply : "Synthetic history message " + index,
        createdAt,
        state: "VISIBLE",
        screenshotId: null,
      });
      await route.fulfill({
        json:
          after === "20"
            ? { thread: target, messages: [message(21)], nextAfter: null }
            : {
                thread: target,
                messages: Array.from({ length: 20 }, (_, index) => message(index + 1)),
                nextAfter: 20,
              },
      });
    } else {
      await route.continue();
    }
  });
  try {
    await page.getByRole("button", { name: "New question" }).click();
    await page.getByRole("button", { name: "Conversation 21", exact: true }).click();
    await expect(page.getByText(reply, { exact: true })).toBeVisible();
    await expect(page.getByRole("list", { name: "Messages" }).getByRole("listitem")).toHaveCount(
      21
    );
    expect(targetRequests).toEqual(["first", "20"]);
    const evidence = process.env.HELPDESK_MOBILE_REFERENCE_EVIDENCE;
    if (evidence) {
      await mkdir(evidence, { recursive: true });
      await page.getByText(reply, { exact: true }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(evidence, "narrow-second-page.jpg"), type: "jpeg" });
    }
  } finally {
    await page.unroute(pattern);
  }
}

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
      fullPage: !remote,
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
    await page.getByText(approval, { exact: true }).scrollIntoViewIfNeeded();
    await capture("approved-reply");

    await context.setOffline(true);
    await page.getByLabel("Message", { exact: true }).fill(followUp);
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByRole("status")).toContainText("Saved messages can be retried");
    await expect(page.getByRole("button", { name: "Retry saved messages" })).toBeVisible();
    await page.getByRole("status").scrollIntoViewIfNeeded();
    await capture("offline-queue");
    if (remote) {
      await page.getByRole("button", { name: "Retry saved messages" }).scrollIntoViewIfNeeded();
      await capture("offline-retry");
    }

    await context.setOffline(false);
    await page.getByRole("button", { name: "Retry saved messages" }).click();
    await expect(page.getByText(followUp, { exact: true })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Retry saved messages" })).toBeHidden();
    await page.getByText(followUp, { exact: true }).scrollIntoViewIfNeeded();
    await capture("follow-up");

    if (!remote && narrow) await verifyReferencePagination(page);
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

const androidSerial = process.env.HELPDESK_MOBILE_REFERENCE_ANDROID_SERIAL;
if (androidSerial) {
  test(testName, async () => {
    const device = (await _android.devices()).find(
      (candidate) => candidate.serial() === androidSerial
    );
    if (!device) throw new Error("Connect the disposable Android test device first");
    device.setDefaultTimeout(30_000);
    try {
      const context = await device.launchBrowser({ args: ["--disable-features=Vulkan"] });
      try {
        const page = context.pages()[0] ?? (await context.newPage());
        await journey(page, true);
      } finally {
        await context.close();
      }
    } finally {
      await device.close();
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
