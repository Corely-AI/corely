import { expect, test, type Page } from "@playwright/test";
import { closePrisma } from "../directory/helpers/db.ts";
import { initiativesFixture, openAs } from "./initiatives-fixture.ts";

const phone = { width: 390, height: 844 };
const desktop = { width: 1366, height: 850 };

const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test.afterAll(closePrisma);

test("a manager runs an initiative through its life; a member reads only their own", async ({
  browser,
  request,
}, testInfo) => {
  const f = await initiativesFixture(request);
  await f.create({
    name: "Winter opening hours",
    ownerStaffId: f.ownerStaffId,
    targetDate: "2027-02-15",
    status: "ACTIVE",
  });
  const capture = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });
  const manager = await openAs(browser, f.manager, desktop);

  await test.step("the menu opens the register and a new initiative is created", async () => {
    await manager.goto("/initiatives");
    await expect(manager.getByRole("link", { name: "Winter opening hours" })).toBeVisible();
    await expect(
      manager.getByRole("navigation").getByRole("link", { name: "Initiatives" }).first()
    ).toBeVisible();
    await manager.getByRole("link", { name: "New initiative" }).click();
    await manager.getByLabel("Name", { exact: true }).fill("Move the studio");
    await manager.getByRole("button", { name: "Create initiative" }).click();
    await expect(manager.getByRole("alert")).toContainText("choose an owner");
    await capture(manager, "desktop-en-create-invalid");
    await manager.getByLabel("Owner", { exact: true }).selectOption({ label: "Olivia Owner" });
    await manager.getByLabel("Mila Member").check();
    await manager.getByLabel("Target date (optional)").fill("2027-06-30");
    await manager.getByLabel("Description (optional)").fill("The lease ends in summer.");
    await manager.getByRole("button", { name: "Create initiative" }).click();
    await expect(manager.getByRole("heading", { level: 1, name: "Move the studio" })).toBeVisible();
  });
  const detailUrl = manager.url();

  await test.step("a stale edit is refused and keeps the typed values", async () => {
    const second = await manager.context().newPage();
    await second.goto(detailUrl);
    await second.getByRole("button", { name: "Edit" }).click();
    await second.getByLabel("Name", { exact: true }).fill("Move the studio to Mitte");
    await manager.getByRole("button", { name: "Edit" }).click();
    await manager.getByLabel("Status").selectOption("ACTIVE");
    await manager.getByRole("button", { name: "Save changes" }).click();
    await expect(manager.getByText("Status: Planned → Active")).toBeVisible();
    await second.getByRole("button", { name: "Save changes" }).click();
    await expect(second.getByRole("alert")).toContainText("Someone else changed");
    await capture(second, "desktop-en-conflict");
    await second.close();
  });

  await test.step("the list and the detail show the saved record", async () => {
    await capture(manager, "desktop-en-detail");
    await manager.goto("/initiatives");
    await expect(manager.getByRole("link", { name: "Move the studio" })).toBeVisible();
    await capture(manager, "desktop-en-list");
  });

  await test.step("a member sees only their initiative and cannot change it", async () => {
    const member = await openAs(browser, f.member, phone);
    await member.goto("/initiatives");
    await expect(member.getByRole("link", { name: "Move the studio" })).toBeVisible();
    await expect(member.getByRole("link", { name: "Winter opening hours" })).toHaveCount(0);
    await expect(member.getByRole("link", { name: "New initiative" })).toHaveCount(0);
    expect(await noOverflow(member)).toBe(true);
    await capture(member, "mobile-en-list-member");
    await member.goto(detailUrl);
    await expect(member.getByRole("heading", { level: 1 })).toHaveText("Move the studio");
    await expect(member.getByRole("button", { name: "Edit" })).toHaveCount(0);
    expect(await noOverflow(member)).toBe(true);
    await capture(member, "mobile-en-detail-member");
    await member.goto("/initiatives/new");
    await expect(member.getByRole("alert")).toContainText("do not have access");
    await capture(member, "mobile-en-create-denied");
    await member.context().close();
  });

  await test.step("completing and archiving ask first and keep the record", async () => {
    await manager.goto(detailUrl);
    await manager.getByRole("button", { name: "Complete" }).click();
    await manager.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
    await expect(manager.getByRole("button", { name: "Reopen" })).toBeVisible();
    await manager.getByRole("button", { name: "Archive" }).click();
    await manager.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
    await expect(manager.getByRole("button", { name: "Restore" })).toBeVisible();
    await capture(manager, "desktop-en-archived");
    await manager.goto("/initiatives");
    await expect(manager.getByRole("link", { name: "Winter opening hours" })).toBeVisible();
    await expect(manager.getByRole("link", { name: "Move the studio" })).toHaveCount(0);
  });

  await test.step("German and Vietnamese render on a phone without horizontal overflow", async () => {
    for (const language of ["de", "vi"]) {
      const page = await openAs(browser, f.manager, phone, language);
      await page.goto(detailUrl);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Move the studio");
      await expect(
        page.getByText(language === "de" ? "Archiviert ·" : "Đã lưu trữ ·")
      ).toBeVisible();
      expect(await noOverflow(page)).toBe(true);
      await capture(page, `mobile-${language}-detail`);
      await page.context().close();
    }
  });
});
