import { expect, test, type Page } from "@playwright/test";
import { closePrisma } from "../directory/helpers/db.ts";
import { assetsFixture, openAs } from "./assets-fixture.ts";

const phone = { width: 390, height: 844 };
const desktop = { width: 1366, height: 850 };

const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test.afterAll(closePrisma);

test("a manager registers, finds, changes and archives equipment; a member can only look it up", async ({
  browser,
  request,
}, testInfo) => {
  const f = await assetsFixture(request);
  await f.register({
    assetTag: "TOOL-7",
    name: "Cordless drill",
    category: "Tools",
    location: "Van 2",
    condition: "FAIR",
  });
  await f.register({ assetTag: "CAM-3", name: "Studio camera", status: "IN_REPAIR" });
  await f.register({ assetTag: "SN-55A", name: "Network switch" });
  const capture = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });

  const manager = await openAs(browser, f.manager, desktop);

  await test.step("the register lists seeded equipment and rejects a duplicate tag", async () => {
    await manager.goto("/equipment");
    await expect(manager.getByRole("link", { name: "TOOL-7" })).toBeVisible();
    await manager.getByRole("link", { name: "Register equipment" }).click();
    await manager.getByLabel("Asset tag").fill("tool 7");
    await manager.getByLabel("Name", { exact: true }).fill("Second drill");
    await manager.getByRole("button", { name: "Register", exact: true }).click();
    await expect(manager.getByRole("alert")).toContainText("already uses this asset tag");
    await capture(manager, "desktop-en-create-duplicate");
  });

  await test.step("the corrected record is registered with warranty dates", async () => {
    await manager.getByLabel("Asset tag").fill("LT-0042");
    await manager.getByLabel("Name", { exact: true }).fill("Laptop 14");
    await manager.getByLabel("Serial number (optional)").fill("SN 55/A");
    await manager.getByLabel("Location (optional)").fill("Berlin office");
    await manager.getByLabel("Warranty starts (optional)").fill("2026-01-01");
    await manager.getByLabel("Warranty ends (optional)").fill("2028-12-31");
    await manager.getByRole("button", { name: "Register", exact: true }).click();
    await expect(manager.getByRole("heading", { level: 1, name: "Laptop 14" })).toBeVisible();
    await expect(manager.getByText("LT-0042 · Version 1")).toBeVisible();
  });

  await test.step("a condition change is saved and shown in the history", async () => {
    await manager.getByRole("button", { name: "Edit" }).click();
    await manager.getByLabel("Condition").selectOption("DAMAGED");
    await manager.getByLabel("Location (optional)").fill("Repair shelf");
    await manager.getByRole("button", { name: "Save changes" }).click();
    await expect(manager.getByRole("status")).toHaveText("Saved.");
    await expect(manager.getByText("Condition: Good → Damaged")).toBeVisible();
    await expect(manager.getByText("Location: Berlin office → Repair shelf")).toBeVisible();
    await capture(manager, "desktop-en-detail-history");
  });

  await test.step("the list finds it by search and disambiguates a hand-typed identifier", async () => {
    await manager.goto("/equipment");
    await expect(manager.getByRole("link", { name: "LT-0042" })).toBeVisible();
    await capture(manager, "desktop-en-list");
    await manager.getByRole("searchbox", { name: "Search" }).fill("repair");
    await manager.getByRole("search").getByRole("button", { name: "Search" }).click();
    await expect(manager.getByRole("link", { name: "LT-0042" })).toBeVisible();
    await expect(manager.getByRole("link", { name: "TOOL-7" })).toHaveCount(0);
    await manager.getByLabel("Exact tag or serial number").fill("nope-1");
    await manager.getByRole("button", { name: "Look up" }).click();
    await expect(manager.getByText("No equipment has this tag or serial number.")).toBeVisible();
    await manager.getByLabel("Exact tag or serial number").fill("sn55a");
    await manager.getByRole("button", { name: "Look up" }).click();
    await expect(manager.getByRole("status")).toContainText("different records");
    await capture(manager, "desktop-en-ambiguous-lookup");
    await manager.getByRole("button", { name: "Open by serial number" }).click();
    await expect(manager.getByRole("heading", { level: 1, name: "Laptop 14" })).toBeVisible();
  });

  const detailUrl = manager.url();

  await test.step("a member with lookup access sees the record read-only", async () => {
    const viewer = await openAs(browser, f.viewer, phone);
    await viewer.goto("/equipment");
    await expect(viewer.getByRole("link", { name: "LT-0042" })).toBeVisible();
    await expect(viewer.getByRole("link", { name: "Register equipment" })).toHaveCount(0);
    expect(await noOverflow(viewer)).toBe(true);
    await capture(viewer, "mobile-en-list-read-only");
    await viewer.getByLabel("Exact tag or serial number").fill("sn55a");
    await viewer.getByRole("button", { name: "Look up" }).click();
    await expect(viewer.getByRole("status")).toContainText("different records");
    expect(await noOverflow(viewer)).toBe(true);
    await capture(viewer, "mobile-en-ambiguous-lookup");
    await viewer.getByRole("button", { name: "Open by asset tag" }).click();
    await expect(viewer.getByRole("heading", { level: 1, name: "Network switch" })).toBeVisible();
    await viewer.goto(detailUrl);
    await expect(viewer.getByRole("heading", { level: 1, name: "Laptop 14" })).toBeVisible();
    await expect(viewer.getByRole("button", { name: "Edit" })).toHaveCount(0);
    await expect(viewer.getByRole("button", { name: "Archive" })).toHaveCount(0);
    expect(await noOverflow(viewer)).toBe(true);
    await capture(viewer, "mobile-en-detail-read-only");
    await viewer.goto("/equipment/new");
    await viewer.getByLabel("Asset tag").fill("X-1");
    await viewer.getByLabel("Name", { exact: true }).fill("Not allowed");
    await viewer.getByRole("button", { name: "Register", exact: true }).click();
    await expect(viewer.getByRole("alert")).toContainText("do not have access");
    await viewer.context().close();
  });

  await test.step("archiving keeps the record findable and restorable", async () => {
    await manager.getByRole("button", { name: "Archive" }).click();
    await manager.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
    await expect(manager.getByRole("button", { name: "Restore" })).toBeVisible();
    await expect(manager.getByRole("button", { name: "Edit" })).toHaveCount(0);
    await capture(manager, "desktop-en-archived");
    await manager.goto("/equipment");
    await expect(manager.getByRole("link", { name: "TOOL-7" })).toBeVisible();
    await expect(manager.getByRole("link", { name: "LT-0042" })).toHaveCount(0);
    await manager.getByLabel("Show").selectOption("archived");
    await manager.getByRole("link", { name: "LT-0042" }).click();
    await manager.getByRole("button", { name: "Restore" }).click();
    await expect(manager.getByRole("button", { name: "Edit" })).toBeVisible();
    await expect(manager.getByText("Restored", { exact: false }).first()).toBeVisible();
  });

  await test.step("German and Vietnamese render on a phone without horizontal overflow", async () => {
    for (const language of ["de", "vi"]) {
      const page = await openAs(browser, f.manager, phone, language);
      await page.goto(detailUrl);
      await expect(page.getByRole("heading", { level: 1, name: "Laptop 14" })).toBeVisible();
      expect(await noOverflow(page)).toBe(true);
      await capture(page, `mobile-${language}-detail`);
      await page.context().close();
    }
  });
});
