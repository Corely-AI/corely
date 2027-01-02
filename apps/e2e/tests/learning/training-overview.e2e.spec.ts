import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { openAs } from "../assets/assets-fixture.ts";
import { closePrisma } from "../directory/helpers/db.ts";
import { learningFixture } from "./learning-fixture.ts";

const phone = { width: 390, height: 844 };
const desktop = { width: 1366, height: 850 };
const own = ["learning.own.read", "learning.own.attest"];

const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

test.afterAll(closePrisma);

test("the overview shows who is outstanding, and a changed procedure can be asked for again", async ({
  browser,
  request,
}, testInfo) => {
  const f = await learningFixture(request);
  const capture = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });

  const owner = await openAs(browser, f.owner, desktop);
  await test.step("the overview explains itself before any path is published", async () => {
    await owner.goto("/learning/overview");
    await expect(owner.getByRole("heading", { level: 1, name: "Training overview" })).toBeVisible();
    await expect(owner.getByText("No published training path yet")).toBeVisible();
    await expect(owner.getByRole("button", { name: "Export CSV" })).toHaveCount(0);
    await capture(owner, "desktop-en-overview-empty");
  });

  const mia = await f.member("Mia Team Lead", [...own, "learning.records.read"]);
  const ben = await f.member("Ben Example", [...own, "knowledge.read"]);
  const lena = await f.member("Lena Example", [...own, "knowledge.read"]);
  const miaStaff = await f.addStaff("Mia Team Lead", mia);
  const lenaStaff = await f.addStaff("Lena Example", lena, miaStaff);
  const benStaff = await f.addStaff("Ben Example", ben);
  const caraStaff = await f.addStaff("Cara Example");
  const danStaff = await f.addStaff("Dan Departed");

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
  const [tillStep, videoStep] = opening.steps.map((step) => step.id);

  // Lena is overdue, Cara has started, Ben and Dan have completed; Dan then leaves.
  const overdue = await f.assign(opening.id, [lenaStaff], day(-2));
  const records = await f.assign(opening.id, [benStaff, caraStaff, danStaff]);
  await f.attest(records.get(benStaff) ?? "", [tillStep, videoStep]);
  await f.attest(records.get(caraStaff) ?? "", [videoStep]);
  await f.attest(records.get(danStaff) ?? "", [tillStep, videoStep]);
  await f.archiveStaff(danStaff);
  expect(overdue.size).toBe(1);

  const people = (page: Page, group: string) =>
    page.getByRole("table", { name: group, exact: true }).getByRole("link");

  await test.step("each published path shows completed, in progress and overdue", async () => {
    await owner.reload();
    const row = owner.getByRole("row").filter({ hasText: "Opening the shop" });
    // Assigned 3, completed 1, in progress 1, overdue 1. Dan has left and is not counted.
    await expect(row.getByRole("cell")).toContainText(["Opening the shop", "3", "1", "1", "1"]);
    await expect(
      owner.getByRole("row").filter({ hasText: "Closing checklist" }).getByRole("cell")
    ).toContainText(["Closing checklist", "0", "0", "0", "0"]);
    await expect(owner.getByText(/Staff who have left are not counted/)).toBeVisible();
    await capture(owner, "desktop-en-overview");
  });

  await test.step("one path lists the people of each group and keeps leavers out", async () => {
    await owner.getByRole("link", { name: "Opening the shop" }).click();
    await expect(owner.getByRole("heading", { level: 1, name: "Opening the shop" })).toBeVisible();
    await expect(people(owner, "Overdue")).toHaveText(["Lena Example"]);
    await expect(people(owner, "In progress")).toHaveText(["Cara Example"]);
    await expect(people(owner, "Completed")).toHaveText(["Ben Example"]);
    await expect(owner.getByText("Dan Departed")).toHaveCount(0);
    await expect(owner.getByText("Records of staff who have left: 1.")).toBeVisible();
    await expect(owner.getByRole("heading", { name: "Changed procedures" })).toHaveCount(0);
    await capture(owner, "desktop-en-path-overview");
    // The leaver's history is kept under Training records.
    await owner.getByRole("link", { name: "Training records" }).last().click();
    await owner.getByLabel("Show").selectOption("completed");
    await expect(owner.getByRole("link", { name: /Dan Departed/ })).toBeVisible();
    await expect(owner.getByRole("row").filter({ hasText: "Dan Departed" })).toContainText(
      "no longer on staff"
    );
    await capture(owner, "desktop-en-records-former-staff");
  });

  await test.step("a republished procedure marks earlier completions as older", async () => {
    await f.republishProcedure(till, "Open the till");
    await owner.goto(`/learning/overview/${opening.id}`);
    await expect(owner.getByRole("heading", { name: "Changed procedures" })).toBeVisible();
    // Ben's completion counts; Dan has left and is not asked.
    await expect(
      owner.getByText("Marked as done on an older version: 1. Published now: version 2.")
    ).toBeVisible();
    await expect(people(owner, "Completed")).toHaveText(["Ben Example"]);
    await capture(owner, "desktop-en-path-overview-changed");
    await owner.getByRole("link", { name: "Ben Example" }).click();
    await owner.waitForURL(/\/learning\/assignments\//);
    await expect(owner.getByRole("listitem").getByText("Older version")).toBeVisible();
    await expect(owner.getByText("Version 2 is published now.")).toBeVisible();
    // Nothing was reopened: the record is still completed until the owner decides.
    await expect(owner.getByText("Completed", { exact: true })).toBeVisible();
    await capture(owner, "desktop-en-record-older-version");
    await owner.getByRole("link", { name: "Back to the overview" }).click();
  });

  await test.step("the training owner decides to ask again and confirms first", async () => {
    await owner.getByRole("button", { name: "Ask to mark as done again: Open the till" }).click();
    const dialog = owner.getByRole("alertdialog");
    await expect(dialog).toContainText("The earlier completion stays on record.");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(people(owner, "Completed")).toHaveText(["Ben Example"]);
    await owner.getByRole("button", { name: "Ask to mark as done again: Open the till" }).click();
    await owner.getByLabel("Due date (optional)").fill(day(14));
    await capture(owner, "desktop-en-ask-again-dialog");
    await owner.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
    await expect(owner.getByRole("status")).toHaveText("Asked again: 1.");
    await expect(people(owner, "In progress")).toHaveText(["Ben Example", "Cara Example"]);
    await expect(owner.getByRole("heading", { name: "Completed (0)" })).toBeVisible();
    await expect(owner.getByRole("heading", { name: "Changed procedures" })).toHaveCount(0);
    await expect(
      owner.getByRole("row").filter({ hasText: "Ben Example" }).getByText("Asked again")
    ).toBeVisible();
    await capture(owner, "desktop-en-asked-again");
  });

  let benRecord = "";
  await test.step("the person marks the changed step again and the first completion is kept", async () => {
    const page = await openAs(browser, ben, phone);
    await page.goto("/learning/my");
    await expect(page.getByText("Asked again")).toBeVisible();
    expect(await noOverflow(page)).toBe(true);
    await capture(page, "mobile-en-my-training-asked-again");
    await page.getByRole("link", { name: "Opening the shop" }).click();
    benRecord = page.url();
    await expect(
      page.getByText(
        /asked for a changed step to be marked as done again\. Completed before that on/
      )
    ).toBeVisible();
    await expect(page.getByText(/Earlier: marked as done on/)).toBeVisible();
    await expect(page.getByText("1 of 2 steps")).toBeVisible();
    expect(await noOverflow(page)).toBe(true);
    await capture(page, "mobile-en-record-asked-again");
    await page.getByRole("button", { name: "Mark as done: Open the till" }).click();
    await expect(page.getByText("Completed", { exact: true })).toBeVisible();
    await expect(page.getByText("Procedure version at that time: 2")).toBeVisible();
    await expect(
      page.getByText(/Earlier: marked as done on .*Procedure version at that time: 1/)
    ).toBeVisible();
    await expect(page.getByText("Asked again")).toHaveCount(0);
    await expect(page.getByRole("listitem").getByText("Older version")).toHaveCount(0);
    expect(await noOverflow(page)).toBe(true);
    await capture(page, "mobile-en-record-attested-again");
    await page.context().close();
  });

  await test.step("the export holds the permitted rows and no leavers", async () => {
    await owner.goto("/learning/overview");
    const download = owner.waitForEvent("download");
    await owner.getByRole("button", { name: "Export CSV" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(`training-overview-${day(0)}.csv`);
    const csv = await readFile(await file.path(), "utf8");
    const lines = csv.trim().split(/\r?\n/);
    expect(lines[0]).toContain("Training path");
    expect(lines[0]).toContain("Steps done on an older version");
    expect(lines).toHaveLength(4);
    for (const name of ["Lena Example", "Ben Example", "Cara Example"]) {
      expect(csv).toContain(name);
    }
    expect(csv).not.toContain("Dan Departed");
  });

  await test.step("a manager sees direct reports only and cannot ask again", async () => {
    const page = await openAs(browser, mia, desktop);
    await page.goto("/learning/overview");
    const row = page.getByRole("row").filter({ hasText: "Opening the shop" });
    await expect(row.getByRole("cell")).toContainText(["Opening the shop", "1", "0", "0", "1"]);
    await expect(page.getByRole("link", { name: "Closing checklist" })).toHaveCount(0);
    await capture(page, "desktop-en-manager-overview");
    await page.getByRole("link", { name: "Opening the shop" }).click();
    await expect(people(page, "Overdue")).toHaveText(["Lena Example"]);
    for (const name of ["Ben Example", "Cara Example", "Dan Departed"]) {
      await expect(page.getByText(name)).toHaveCount(0);
    }
    await expect(page.getByRole("button", { name: /Ask to mark as done again/ })).toHaveCount(0);
    await capture(page, "desktop-en-manager-path-overview");
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export CSV" }).click();
    const csv = await readFile(await (await download).path(), "utf8");
    expect(csv).toContain("Lena Example");
    expect(csv.trim().split(/\r?\n/)).toHaveLength(2);
    // A path with no record of a direct report stays closed.
    await page.goto(`/learning/overview/${closing.id}`);
    await expect(page.getByRole("alert")).toContainText("is not available to you");
    await page.context().close();
  });

  await test.step("someone without record access is refused", async () => {
    const page = await openAs(browser, lena, phone);
    await page.goto("/learning/overview");
    await expect(page.getByRole("alert")).toHaveText(
      "You do not have access to the training overview."
    );
    await page.goto(`/learning/overview/${opening.id}`);
    await expect(page.getByRole("alert")).toContainText(
      "You do not have access to the training overview."
    );
    expect(await noOverflow(page)).toBe(true);
    await capture(page, "mobile-en-overview-denied");
    await page.context().close();
  });

  await test.step("the screens hold in German and Vietnamese on a phone", async () => {
    // A second republish gives the phone screens a changed procedure to show.
    await f.republishProcedure(till, "Open the till");
    for (const language of ["de", "vi"]) {
      const page = await openAs(browser, f.owner, phone, language);
      await page.goto("/learning/overview");
      await expect(page.getByRole("link", { name: "Opening the shop" })).toBeVisible();
      expect(await noOverflow(page)).toBe(true);
      await capture(page, `mobile-${language}-overview`);
      await page.getByRole("link", { name: "Opening the shop" }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Opening the shop" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Lena Example" })).toBeVisible();
      expect(await noOverflow(page)).toBe(true);
      await capture(page, `mobile-${language}-path-overview`);
      await page.goto(benRecord);
      await expect(page.getByRole("heading", { level: 1, name: "Opening the shop" })).toBeVisible();
      expect(await noOverflow(page)).toBe(true);
      await capture(page, `mobile-${language}-record-older-version`);
      await page.context().close();
    }
    const german = await openAs(browser, f.owner, desktop, "de");
    await german.goto(`/learning/overview/${opening.id}`);
    await expect(german.getByRole("heading", { name: "Geänderte Verfahren" })).toBeVisible();
    await german.getByRole("button", { name: /Erneute Bestätigung anfordern/ }).click();
    await expect(german.getByRole("alertdialog")).toBeVisible();
    await capture(german, "desktop-de-ask-again-dialog");
    await german.context().close();
  });

  await owner.context().close();
});
