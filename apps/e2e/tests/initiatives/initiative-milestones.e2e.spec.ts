import { expect, test, type Page } from "@playwright/test";
import { closePrisma } from "../directory/helpers/db.ts";
import { initiativesFixture, openAs } from "./initiatives-fixture.ts";

const phone = { width: 390, height: 844 };
const desktop = { width: 1366, height: 850 };

const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const card = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name }) });

test.afterAll(closePrisma);

test("milestone work is done in Daily Work and followed on the initiative", async ({
  browser,
  request,
}, testInfo) => {
  const f = await initiativesFixture(request);
  const initiative = await f.create({
    name: "Move the studio",
    ownerStaffId: f.ownerStaffId,
    memberStaffIds: [f.memberStaffId],
    status: "ACTIVE",
  });
  await f.post("/tasks", { title: "Order paint", ownerStaffId: f.ownerStaffId });
  const capture = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });
  const manager = await openAs(browser, f.manager, desktop);

  await test.step("the manager adds milestones, a new task and an existing one", async () => {
    await manager.goto(`/initiatives/${initiative.id}`);
    await expect(manager.getByText("No milestones yet.")).toBeVisible();
    for (const name of ["Sign lease", "Open doors"]) {
      await manager.getByRole("button", { name: "Add milestone" }).click();
      const form = manager.getByRole("form", { name: "Add milestone" });
      await form.getByLabel("Milestone name").fill(name);
      await form.getByLabel("Target date (optional)").fill("2027-02-01");
      await form.getByRole("button", { name: "Add milestone" }).click();
      await expect(manager.getByRole("heading", { level: 3, name })).toBeVisible();
    }
    const lease = card(manager, "Sign lease");
    await lease.getByRole("button", { name: "Add task" }).click();
    await lease.getByLabel("Task", { exact: true }).fill("Call the landlord");
    await lease.getByLabel("Assignee").selectOption({ label: "Mila Member" });
    await lease.getByLabel("Due (optional)").fill("2027-01-20T10:00");
    await capture(manager, "desktop-en-add-task");
    await lease.getByRole("button", { name: "Create task" }).click();
    await expect(lease.getByRole("link", { name: "Call the landlord" })).toBeVisible();
    await lease.getByRole("button", { name: "Link a task" }).click();
    await lease.getByRole("button", { name: "Link: Order paint" }).click();
    await expect(lease.getByRole("link", { name: "Order paint" })).toBeVisible();
    await capture(manager, "desktop-en-milestones");
  });

  await test.step("the assignee follows the link back and completes the task", async () => {
    const member = await openAs(browser, f.member, phone);
    await member.goto("/tasks");
    const task = member.getByText("Call the landlord").first();
    await expect(task).toBeVisible();
    await member.getByText("Task context").first().click();
    const back = member.getByRole("link", { name: "Milestone" });
    await expect(back).toBeVisible();
    await back.scrollIntoViewIfNeeded();
    await capture(member, "mobile-en-daily-work-context");
    await back.click();
    await expect(member.getByRole("heading", { level: 3, name: "Sign lease" })).toBeInViewport();
    // The owner's task is linked too, but this member may not see it.
    await expect(member.getByText(/^1 linked task is hidden/)).toBeVisible();
    await expect(member.getByText("Order paint")).toHaveCount(0);
    expect(await noOverflow(member)).toBe(true);
    await capture(member, "mobile-en-milestones-member");
    await member.getByRole("link", { name: "Call the landlord" }).click();
    await member
      .getByRole("button", { name: /complete/i })
      .first()
      .click();
    await expect(member.getByRole("button", { name: /reopen/i }).first()).toBeVisible();
    await member.context().close();
  });

  await test.step("the milestone shows the new status and can be removed alone", async () => {
    await manager.reload();
    const lease = card(manager, "Sign lease");
    await expect(lease.getByText("Completed", { exact: true })).toBeVisible();
    await lease.getByRole("button", { name: "Mark as reached" }).click();
    await expect(lease.getByText("Reached", { exact: true })).toBeVisible();
    await lease.getByRole("button", { name: "Remove" }).click();
    await capture(manager, "desktop-en-remove-milestone");
    await manager.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
    await expect(manager.getByRole("heading", { level: 3, name: "Sign lease" })).toHaveCount(0);
    await manager.goto("/tasks?view=team");
    await expect(manager.getByText("Order paint").first()).toBeVisible();
  });

  await test.step("German and Vietnamese render on a phone without horizontal overflow", async () => {
    for (const language of ["de", "vi"]) {
      const page = await openAs(browser, f.manager, phone, language);
      await page.goto(`/initiatives/${initiative.id}`);
      await expect(
        page.getByRole("button", {
          name: language === "de" ? "Aufgabe hinzufügen" : "Thêm công việc",
        })
      ).toBeVisible();
      expect(await noOverflow(page)).toBe(true);
      await capture(page, `mobile-${language}-milestones`);
      await page.context().close();
    }
  });
});
