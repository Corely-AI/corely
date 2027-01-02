import { expect, test, type Page } from "@playwright/test";
import { openAs } from "../assets/assets-fixture.ts";
import { closePrisma } from "../directory/helpers/db.ts";
import { learningFixture } from "./learning-fixture.ts";

const phone = { width: 390, height: 844 };
const desktop = { width: 1366, height: 850 };
const own = ["learning.own.read", "learning.own.attest"];

const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test.afterAll(closePrisma);

test("training is assigned, attested by the person, confirmed by the reviewer and followed up", async ({
  browser,
  request,
}, testInfo) => {
  const f = await learningFixture(request);
  const capture = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });
  const today = new Date().toISOString().slice(0, 10);

  const lena = await f.member("Lena Example", [...own, "knowledge.read", "tasks.read"]);
  const mia = await f.member("Mia Team Lead", [...own, "learning.records.read"]);
  const rita = await f.member("Rita Reviewer", [...own, "learning.paths.read", "knowledge.read"]);
  const unlinked = await f.member("Uma Unlinked", own);
  const miaStaff = await f.addStaff("Mia Team Lead", mia);
  await f.addStaff("Lena Example", lena, miaStaff);
  await f.addStaff("Ben Example");
  const ritaStaff = await f.addStaff("Rita Reviewer", rita);

  const till = await f.procedure("Open the till");
  const opening = await f.path({
    name: "Opening the shop",
    steps: [
      { kind: "procedure", procedureId: till },
      { kind: "link", title: "Fire safety video", url: "https://example.com/fire-safety" },
    ],
  });
  await f.publishPath(opening.id, opening.version);
  const closing = await f.path({
    name: "Closing checklist",
    steps: [{ kind: "link", title: "Alarm guide", url: "https://example.com/alarm" }],
  });
  await f.publishPath(closing.id, closing.version);

  const owner = await openAs(browser, f.owner, desktop);

  await test.step("records start empty and explain the first step", async () => {
    await owner.goto("/learning/records");
    await expect(owner.getByText("No training records found")).toBeVisible();
    await expect(owner.getByText("Assign a published path to staff to start.")).toBeVisible();
    await capture(owner, "desktop-en-records-empty");
  });

  await test.step("the owner names a reviewer on the path", async () => {
    await owner.goto(`/learning/paths/${opening.id}`);
    const reviewer = owner.getByLabel("Completion is confirmed by");
    await expect(reviewer.getByRole("option", { name: "Rita Reviewer" })).toBeAttached();
    await reviewer.selectOption({ label: "Rita Reviewer" });
    await owner.getByRole("button", { name: "Save reviewer" }).click();
    await expect(owner.getByRole("status")).toHaveText("Saved.");
    await capture(owner, "desktop-en-path-reviewer");
  });

  await test.step("assigning asks for a path and a person, then assigns with a due date", async () => {
    await owner.getByRole("link", { name: "Assign training" }).click();
    await expect(owner.getByLabel("Training path", { exact: true })).toHaveValue(opening.id);
    await expect(owner.getByText("Completion is confirmed by: Rita Reviewer")).toBeVisible();
    await owner.getByRole("button", { name: "Assign", exact: true }).click();
    await expect(owner.getByRole("alert")).toHaveText("Choose a path and at least one person.");
    await capture(owner, "desktop-en-assign-invalid");
    await owner.getByLabel("Lena Example").check();
    await expect(owner.getByText("Selected: 1 of at most 50")).toBeVisible();
    await owner.getByLabel("Due date (optional)").fill(today);
    await capture(owner, "desktop-en-assign");
    await owner.getByRole("button", { name: "Assign", exact: true }).click();
    await expect(owner.getByRole("status")).toHaveText(
      "Newly assigned: 1. Already assigned, left unchanged: 0."
    );
    // Assigning the same path again changes nothing.
    await owner.getByLabel("Lena Example").check();
    await owner.getByRole("button", { name: "Assign", exact: true }).click();
    await expect(owner.getByRole("status")).toHaveText(
      "Newly assigned: 0. Already assigned, left unchanged: 1."
    );
  });

  await test.step("the record list shows the person, progress, due date and reviewer", async () => {
    await owner.goto("/learning/records");
    const row = owner.getByRole("row").filter({ hasText: "Lena Example" });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Opening the shop");
    await expect(row).toContainText("Not started");
    await expect(row).toContainText("0 of 2 steps");
    await expect(row).toContainText("Rita Reviewer");
    await capture(owner, "desktop-en-records");
    await owner.getByLabel("Show").selectOption("completed");
    await expect(owner.getByText("Try another filter.")).toBeVisible();
  });

  const lenaPage = await openAs(browser, lena, phone);
  let recordUrl = "";

  // Assigning only queues the task of training that is due; the outbox creates it.
  await f.runOutbox();

  await test.step("the person sees their training and marks each step as done", async () => {
    await lenaPage.goto("/learning/my");
    await expect(lenaPage.getByRole("heading", { level: 1, name: "My training" })).toBeVisible();
    await expect(lenaPage.getByRole("link", { name: "Opening the shop" })).toBeVisible();
    expect(await noOverflow(lenaPage)).toBe(true);
    await capture(lenaPage, "mobile-en-my-training");
    await lenaPage.getByRole("link", { name: "Opening the shop" }).click();
    await expect(
      lenaPage.getByRole("heading", { level: 1, name: "Opening the shop" })
    ).toBeVisible();
    recordUrl = lenaPage.url();
    // The task for the due date exists already and links back to this record.
    await expect(lenaPage.getByText("A task was created in Tasks.")).toBeVisible();
    await expect(lenaPage.getByRole("link", { name: "Open task" })).toBeVisible();
    for (const name of ["Confirm completion", "Withdraw"]) {
      await expect(lenaPage.getByRole("button", { name })).toHaveCount(0);
    }
    expect(await noOverflow(lenaPage)).toBe(true);
    await capture(lenaPage, "mobile-en-assignment");
    // The procedure changes while Lena has version 1 on screen: she is asked to read it first.
    await f.republishProcedure(till, "Open the till");
    await lenaPage.getByRole("button", { name: "Mark as done: Open the till" }).click();
    await expect(lenaPage.getByRole("alert")).toContainText(
      "The procedure was published again in the meantime."
    );
    await expect(lenaPage.getByText("0 of 2 steps")).toBeVisible();
    expect(await noOverflow(lenaPage)).toBe(true);
    await lenaPage.getByRole("alert").scrollIntoViewIfNeeded();
    await capture(lenaPage, "mobile-en-procedure-republished");
    await lenaPage.getByRole("button", { name: "Reload" }).click();
    await expect(lenaPage.getByRole("alert")).toHaveCount(0);
    await lenaPage.getByRole("button", { name: "Mark as done: Open the till" }).click();
    await expect(lenaPage.getByText("1 of 2 steps")).toBeVisible();
    await expect(lenaPage.getByText(/Marked as done on .* by Lena Example/)).toBeVisible();
    await expect(lenaPage.getByText("Procedure version at that time: 2")).toBeVisible();
    await lenaPage.getByRole("button", { name: "Mark as done: Fire safety video" }).click();
    await expect(lenaPage.getByText("Waiting for confirmation")).toBeVisible();
    await expect(lenaPage.getByText(/The reviewer still has to confirm completion/)).toBeVisible();
    await expect(lenaPage.getByRole("button", { name: /Mark as done/ })).toHaveCount(0);
    expect(await noOverflow(lenaPage)).toBe(true);
    await capture(lenaPage, "mobile-en-awaiting-confirmation");
  });

  await test.step("a manager sees a direct report's record read-only", async () => {
    const page = await openAs(browser, mia, desktop);
    await page.goto("/learning/records");
    await expect(page.getByRole("link", { name: "Lena Example" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Assign training" })).toHaveCount(0);
    await page.getByRole("link", { name: "Lena Example" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Opening the shop" })).toBeVisible();
    for (const name of ["Confirm completion", "Withdraw", /Mark as done/]) {
      await expect(page.getByRole("button", { name })).toHaveCount(0);
    }
    // Lena's task belongs to Lena: its link is not shown to her manager.
    await expect(page.getByRole("link", { name: "Open task" })).toHaveCount(0);
    await capture(page, "desktop-en-manager-read-only");
    await page.goto("/learning/records/assign");
    await expect(page.getByRole("alert")).toHaveText("You do not have access to training records.");
    await page.goto("/learning/my");
    await expect(page.getByText("No training is assigned to you")).toBeVisible();
    await page.context().close();
  });

  await test.step("the reviewer confirms completion after an explicit confirmation", async () => {
    const page = await openAs(browser, rita, desktop);
    await page.goto("/learning/my");
    const waiting = page.getByRole("table", { name: "Waiting for your confirmation" });
    await expect(waiting).toContainText("Lena Example");
    await capture(page, "desktop-en-reviewer-queue");
    await waiting.getByRole("link", { name: "Opening the shop" }).click();
    await expect(page.getByRole("button", { name: /Mark as done/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Confirm completion" }).click();
    await expect(page.getByRole("alertdialog")).toContainText("records under your name");
    await capture(page, "desktop-en-confirm-dialog");
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
    await expect(page.getByText(/Completion confirmed on .* by Rita Reviewer/)).toBeVisible();
    await expect(page.getByText("Completed", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Confirm completion" })).toHaveCount(0);
    await capture(page, "desktop-en-completed");
    // Records of people she does not review stay closed to her.
    await page.goto("/learning/records");
    await expect(page.getByRole("alert")).toHaveText("You do not have access to training records.");
    await page.context().close();
  });

  await test.step("a reviewer cannot confirm their own training", async () => {
    await owner.goto(`/learning/records/assign?pathId=${opening.id}`);
    await owner.locator(`[id="assign-staff-${ritaStaff}"]`).check();
    await owner.getByRole("button", { name: "Assign", exact: true }).click();
    await expect(owner.getByRole("status")).toContainText("Newly assigned: 1.");
    const page = await openAs(browser, rita, phone);
    await page.goto("/learning/my");
    await page.getByRole("link", { name: "Opening the shop" }).click();
    for (const step of ["Open the till", "Fire safety video"]) {
      await page.getByRole("button", { name: `Mark as done: ${step}` }).click();
      await expect(page.getByRole("button", { name: `Mark as done: ${step}` })).toHaveCount(0);
    }
    await expect(page.getByText(/Nobody confirms their own training/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Confirm completion" })).toHaveCount(0);
    expect(await noOverflow(page)).toBe(true);
    await capture(page, "mobile-en-own-confirmation");
    await page.goto("/learning/my");
    await expect(page.getByRole("link", { name: "Opening the shop" })).toHaveCount(1);
    await expect(page.getByRole("table", { name: "Waiting for your confirmation" })).toHaveCount(0);
    await page.context().close();
  });

  await test.step("a later due date schedules the task, and open training can be withdrawn", async () => {
    await owner.goto(`/learning/records/assign?pathId=${closing.id}`);
    await expect(owner.getByText(/No confirmation needed/)).toBeVisible();
    await owner.getByLabel("Ben Example").check();
    await owner.getByLabel("Due date (optional)").fill("2099-01-31");
    await owner.getByRole("button", { name: "Assign", exact: true }).click();
    await expect(owner.getByRole("status")).toContainText("Newly assigned: 1.");
    await owner.goto("/learning/records");
    await owner.getByRole("link", { name: "Ben Example" }).click();
    await expect(owner.getByText("A task will be created in Tasks on the due date.")).toBeVisible();
    await expect(owner.getByText(/You are recording steps for Ben Example/)).toBeVisible();
    await owner.getByRole("button", { name: "Withdraw" }).click();
    await expect(owner.getByRole("alertdialog")).toContainText("Steps already marked as done");
    await capture(owner, "desktop-en-withdraw-confirm");
    await owner.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
    await expect(owner.getByText(/Withdrawn on/)).toBeVisible();
    await expect(owner.getByRole("button", { name: /Mark as done/ })).toHaveCount(0);
    await capture(owner, "desktop-en-withdrawn");
    await owner.goto("/learning/records");
    await owner.getByLabel("Show").selectOption("completed");
    await expect(owner.getByRole("link", { name: "Lena Example" })).toBeVisible();
    await expect(owner.getByRole("link", { name: "Ben Example" })).toHaveCount(0);
  });

  await test.step("the completed record keeps who attested and confirmed", async () => {
    await lenaPage.goto(recordUrl);
    await expect(lenaPage.getByText(/Completed on/)).toBeVisible();
    await expect(lenaPage.getByText(/Completion confirmed on .* by Rita Reviewer/)).toBeVisible();
    expect(await noOverflow(lenaPage)).toBe(true);
    await lenaPage.context().close();
  });

  await test.step("an account without a staff profile is told why it has no training", async () => {
    const page = await openAs(browser, unlinked, phone);
    await page.goto("/learning/my");
    await expect(page.getByText("Your account is not linked to a staff profile")).toBeVisible();
    expect(await noOverflow(page)).toBe(true);
    await capture(page, "mobile-en-not-linked");
    await page.goto(recordUrl);
    await expect(page.getByRole("alert")).toContainText("does not exist or is not available");
    await page.context().close();
  });

  await test.step("the screens hold in German and Vietnamese on a phone", async () => {
    for (const language of ["de", "vi"]) {
      const page = await openAs(browser, lena, phone, language);
      await page.goto("/learning/my");
      await expect(page.getByRole("link", { name: "Opening the shop" })).toBeVisible();
      expect(await noOverflow(page)).toBe(true);
      await capture(page, `mobile-${language}-my-training`);
      await page.goto(recordUrl);
      await expect(page.getByRole("heading", { level: 1, name: "Opening the shop" })).toBeVisible();
      expect(await noOverflow(page)).toBe(true);
      await capture(page, `mobile-${language}-assignment`);
      await page.context().close();
    }
    const german = await openAs(browser, f.owner, phone, "de");
    await german.goto(`/learning/records/assign?pathId=${closing.id}`);
    await expect(german.getByRole("button", { name: "Zuweisen" })).toBeVisible();
    expect(await noOverflow(german)).toBe(true);
    await capture(german, "mobile-de-assign");
    await german.goto("/learning/records");
    await expect(german.getByRole("heading", { level: 1 })).toHaveText("Schulungsnachweise");
    await capture(german, "mobile-de-records");
    await german.context().close();
  });

  await owner.context().close();
});
