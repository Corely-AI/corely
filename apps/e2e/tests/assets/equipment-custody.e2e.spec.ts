import { expect, test, type Page } from "@playwright/test";
import { closePrisma } from "../directory/helpers/db.ts";
import { assetsFixture, openAs } from "./assets-fixture.ts";

const phone = { width: 390, height: 844 };
const desktop = { width: 1366, height: 850 };
const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test.afterAll(closePrisma);

test("equipment is handed over, confirmed, kept visible after a departure and returned", async ({
  browser,
  request,
}, testInfo) => {
  const f = await assetsFixture(request);
  const lena = await f.addStaff("Lena Vogt", f.viewer.userId);
  const ben = await f.addStaff("Ben Adler");
  const laptop = await f.register({ assetTag: "LT-0042", name: "Laptop 14" });
  const capture = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });
  const url = `/equipment/${laptop.id}`;
  const manager = await openAs(browser, f.manager, desktop);
  const holder = manager.getByRole("region", { name: "Holder" });

  await test.step("a manager hands the laptop to Lena", async () => {
    await manager.goto(url);
    await expect(holder.getByText("Nobody holds this item")).toBeVisible();
    await holder.getByRole("button", { name: "Hand over" }).click();
    await holder.getByLabel("Team member").selectOption({ label: "Lena Vogt" });
    await holder.getByLabel("Expected return (optional)").fill("2030-01-31");
    await holder.getByLabel("Note (optional)").fill("With charger");
    await capture(manager, "desktop-en-handover-form");
    await holder.getByRole("button", { name: "Save" }).click();
    await expect(holder.getByText("Lena Vogt")).toBeVisible();
    await expect(holder.getByText("Not confirmed")).toBeVisible();
  });

  await test.step("Lena confirms receipt on her phone and sees nothing else about custody", async () => {
    const member = await openAs(browser, f.viewer, phone);
    await member.goto("/equipment/mine");
    await expect(member.getByRole("heading", { name: "Laptop 14" })).toBeVisible();
    expect(await noOverflow(member)).toBe(true);
    await capture(member, "mobile-en-mine-unconfirmed");
    await member.getByRole("button", { name: "I have received this item" }).click();
    await expect(member.getByText(/Receipt confirmed on/)).toBeVisible();
    await member.goto(url);
    await expect(member.getByText("Handed over to someone")).toBeVisible();
    await expect(member.getByRole("region", { name: "Holder" })).toHaveCount(0);
    await member.goto("/equipment/custody");
    await expect(member.getByRole("alert")).toContainText("do not have access");
    await member.context().close();
  });

  await test.step("a direct handover keeps Lena as an earlier holder", async () => {
    await manager.reload();
    await expect(holder.getByText("Not confirmed")).toHaveCount(0);
    await holder.getByRole("button", { name: "Hand over to someone else" }).click();
    await holder.getByLabel("Team member").selectOption({ label: "Ben Adler" });
    await holder.getByLabel("Condition", { exact: true }).selectOption("FAIR");
    await holder.getByRole("button", { name: "Save" }).click();
    await expect(holder.getByText("Ben Adler")).toBeVisible();
    await expect(holder.getByRole("listitem").getByText("Lena Vogt")).toBeVisible();
    await capture(manager, "desktop-en-detail-custody");
  });

  await test.step("Ben leaves: the item stays listed as outstanding and cannot be archived", async () => {
    await f.archiveStaff(ben);
    await manager.goto("/equipment/custody");
    await expect(
      manager.getByText("Items still held by people who left the team: 1")
    ).toBeVisible();
    await manager.getByRole("button", { name: "Show these items" }).click();
    await expect(manager.getByText("Left the team", { exact: true })).toBeVisible();
    await capture(manager, "desktop-en-overview-departed");
    await manager.getByRole("link", { name: "LT-0042" }).click();
    await manager.getByRole("button", { name: "Archive" }).click();
    await manager.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
    await expect(manager.getByText(/Record the return before archiving/)).toBeVisible();
  });

  await test.step("the return closes it and the condition is kept", async () => {
    await manager.goto(url);
    await holder.getByRole("button", { name: "Record return" }).click();
    await holder.getByLabel("Condition", { exact: true }).selectOption("DAMAGED");
    await holder.getByRole("button", { name: "Save" }).click();
    await expect(holder.getByText("Nobody holds this item")).toBeVisible();
    await expect(holder.getByRole("listitem")).toHaveCount(2);
    await manager.goto("/equipment/custody");
    await expect(manager.getByText("No handovers found")).toBeVisible();
  });

  await test.step("German and Vietnamese render on a phone without horizontal overflow", async () => {
    await f.assign(laptop.id, lena);
    for (const [language, name] of [
      ["de", "Meine Ausstattung"],
      ["vi", "Thiết bị của tôi"],
    ]) {
      const page = await openAs(browser, f.viewer, phone, language);
      await page.goto("/equipment/mine");
      await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Laptop 14" })).toBeVisible();
      expect(await noOverflow(page)).toBe(true);
      await capture(page, `mobile-${language}-mine`);
      await page.context().close();
    }
  });
});
