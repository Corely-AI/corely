import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { closePrisma, getPrisma } from "../directory/helpers/db.ts";
import { assetsFixture, openAs } from "./assets-fixture.ts";

const phone = { width: 390, height: 844 };
const desktop = { width: 1366, height: 850 };
const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test.afterAll(closePrisma);

test("a due return becomes one linked task, with a checklist and an export", async ({
  browser,
  request,
}, testInfo) => {
  const f = await assetsFixture(request);
  const lena = await f.addStaff("Lena Vogt");
  await f.addStaff("Ben Adler");
  const laptop = await f.register({ assetTag: "LT-0042", name: "Laptop 14", serialNumber: "SN-1" });
  const projector = await f.register({
    assetTag: "PR-0007",
    name: "Projector",
    warrantyEndDate: day(10),
  });
  await f.assign(laptop.id, lena, {
    assignedAt: new Date(Date.now() - 5 * 86_400_000).toISOString(),
    expectedReturnDate: day(-1),
    note: "With charger",
  });
  const capture = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });
  const manager = await openAs(browser, f.manager, desktop);
  const row = (tag: string) => manager.getByRole("row").filter({ hasText: tag });

  await test.step("both dates are listed with their origin", async () => {
    await manager.goto("/equipment/follow-ups");
    await expect(row("LT-0042").getByText("Overdue", { exact: true })).toBeVisible();
    await expect(row("LT-0042").getByText("Lena Vogt")).toBeVisible();
    await expect(row("LT-0042")).toContainText("Expected return in the handover");
    await expect(row("PR-0007")).toContainText("Warranty end in the equipment record");
  });

  await test.step("a follow-up task is created once and links back", async () => {
    await row("LT-0042").getByRole("button", { name: "Create follow-up task" }).click();
    await manager.getByLabel("Task for").selectOption({ label: "Ben Adler" });
    await capture(manager, "desktop-en-reminder-form");
    await manager.getByRole("button", { name: "Create", exact: true }).click();
    await expect(row("LT-0042")).toContainText("Follow-up task created");
    await expect(row("LT-0042").getByRole("button", { name: "Create follow-up task" })).toHaveCount(
      0
    );
  });

  await test.step("a later warranty reminder is scheduled and can be cancelled", async () => {
    await row("PR-0007").getByRole("button", { name: "Create follow-up task" }).click();
    await manager.getByLabel("Task for").selectOption({ label: "Ben Adler" });
    await manager.getByLabel("Create the task on").fill(day(5));
    await manager.getByRole("button", { name: "Create", exact: true }).click();
    await expect(row("PR-0007")).toContainText("Task will be created on");
    await capture(manager, "desktop-en-follow-ups");
    await row("PR-0007").getByRole("button", { name: "Cancel reminder" }).click();
    await expect(row("PR-0007")).toContainText("Reminder cancelled");
  });

  await test.step("the background runner creates the task of a scheduled reminder", async () => {
    await row("PR-0007").getByRole("button", { name: "Create follow-up task" }).click();
    await manager.getByLabel("Task for").selectOption({ label: "Ben Adler" });
    await manager.getByLabel("Create the task on").fill(day(5));
    await manager.getByRole("button", { name: "Create", exact: true }).click();
    await expect(row("PR-0007")).toContainText("Task will be created on");
    // Bring the delivery forward instead of waiting five days, then run the real outbox runner.
    await getPrisma().outboxEvent.updateMany({
      where: {
        eventType: "assets.equipment-reminder.due",
        payloadJson: { contains: projector.id },
      },
      data: { availableAt: new Date(0) },
    });
    const run = await request.post(
      `${process.env.API_URL ?? "http://localhost:3000"}/internal/background/outbox/run`,
      { data: { limit: 200 } }
    );
    expect(run.ok(), await run.text()).toBe(true);
    await manager.reload();
    await expect(row("PR-0007")).toContainText("Follow-up task created");
  });

  await test.step("the export holds the same rows", async () => {
    const download = manager.waitForEvent("download");
    await manager.getByRole("button", { name: "Export CSV" }).click();
    const csv = await readFile(await (await download).path(), "utf8");
    expect(csv).toContain("LT-0042");
    expect(csv).toContain("custody-assignment.expectedReturnDate");
    expect(csv).toContain("PR-0007");
  });

  await test.step("the task names neither item nor holder and opens the equipment", async () => {
    await row("LT-0042").getByRole("link", { name: "Open task" }).click();
    await expect(
      manager.getByText(`Follow up on an equipment return, due ${day(-1)}`).first()
    ).toBeVisible();
    await manager.getByText("Task context").click();
    const link = manager.locator(`a[href*="/equipment/${laptop.id}"]`);
    await expect(link).toBeVisible();
    await expect(manager.getByText("LT-0042")).toHaveCount(0);
    await capture(manager, "desktop-en-task");
    await link.click();
    await expect(manager.getByRole("heading", { level: 1, name: /Laptop 14/ })).toBeVisible();
  });

  await test.step("the checklist prepares the return and leaves custody as it is", async () => {
    const checklist = manager.getByRole("region", { name: "Return checklist" });
    await checklist.getByRole("button", { name: "Prepare checklist" }).click();
    await expect(checklist.getByText("LT-0042 · SN-1")).toBeVisible();
    await expect(checklist.getByText("With charger")).toBeVisible();
    await checklist.scrollIntoViewIfNeeded();
    await capture(manager, "desktop-en-checklist");
    await expect(
      manager.getByRole("region", { name: "Holder" }).getByText("Lena Vogt")
    ).toBeVisible();
    await expect(
      manager.getByRole("region", { name: "Purchase" }).getByText("No bill linked")
    ).toBeVisible();
  });

  await test.step("a lookup member sees warranties only, on a phone", async () => {
    const member = await openAs(browser, f.viewer, phone);
    await member.goto("/equipment/follow-ups");
    await expect(member.getByText(/You see warranties only/)).toBeVisible();
    await expect(member.getByText("Lena Vogt")).toHaveCount(0);
    await expect(member.getByText("LT-0042")).toHaveCount(0);
    await expect(member.getByRole("button", { name: "Create follow-up task" })).toHaveCount(0);
    expect(await noOverflow(member)).toBe(true);
    await capture(member, "mobile-en-warranties-only");
    await member.context().close();
  });

  await test.step("German and Vietnamese render on a phone without horizontal overflow", async () => {
    for (const [language, name] of [
      ["de", "Fällige Rückgaben und Garantien"],
      ["vi", "Thiết bị đến hạn trả và bảo hành"],
    ]) {
      const page = await openAs(browser, f.manager, phone, language);
      await page.goto("/equipment/follow-ups");
      await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
      await expect(page.getByText("LT-0042")).toBeVisible();
      expect(await noOverflow(page)).toBe(true);
      await capture(page, `mobile-${language}-follow-ups`);
      await page.context().close();
    }
  });
});
