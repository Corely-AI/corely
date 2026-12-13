import { expect, test, type Page } from "@playwright/test";
import { closePrisma } from "../directory/helpers/db.ts";
import { civilDate, openAs, shiftsFixture } from "./shifts-fixture.ts";

const phone = { width: 390, height: 844 };
const desktop = { width: 1366, height: 850 };

const card = (page: Page, label: string) =>
  page.getByRole("listitem").filter({ hasText: label }).last();
const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

async function approve(page: Page) {
  await page.getByRole("button", { name: "Approve request", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Approve request", exact: true })
    .click();
}

test.afterAll(closePrisma);

test("staff claim and swap published shifts and a manager's approval republishes the roster", async ({
  browser,
  request,
}, testInfo) => {
  const f = await shiftsFixture(request);
  const lena = await f.addStaff("Lena");
  const ben = await f.addStaff("Ben");
  const draft = await f.createRoster([
    { date: civilDate(3), label: "Front desk", staffId: lena.staffId },
    { date: civilDate(4), label: "Open studio", staffId: null },
    { date: civilDate(5), label: "Closing", staffId: ben.staffId },
  ]);
  const shiftId = (label: string) => draft.shifts.find((shift) => shift.label === label)!.id;
  const capture = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });

  const staff = await openAs(browser, lena, phone);
  const manager = await openAs(browser, f.manager, desktop);

  await test.step("a draft stays invisible to staff until it is published", async () => {
    await staff.goto("/shifts/me");
    await expect(staff.getByText("No published shifts in this range.")).toBeVisible();

    await manager.goto(`/shifts/rosters/${draft.id}`);
    await expect(manager.getByRole("heading", { level: 1, name: "Studio week" })).toBeVisible();
    await capture(manager, "desktop-roster-detail");
    await manager.getByRole("button", { name: "Publish version" }).click();
    await manager.getByRole("dialog").getByRole("button", { name: "Publish", exact: true }).click();
    await expect(manager.getByText("Version 1", { exact: true })).toBeVisible();

    await staff.reload();
    await expect(card(staff, "Front desk")).toBeVisible();
    await expect(staff.getByText("Closing")).toHaveCount(0);
  });

  await test.step("two claims compete for one open shift and only one is applied", async () => {
    await card(staff, "Open studio").getByRole("button", { name: "Claim shift" }).click();
    await card(staff, "Open studio").getByRole("button", { name: "Send request" }).click();
    await expect(staff.getByText(/^Request sent\./)).toBeVisible();

    // Paging away and back keeps the sent claim instead of offering it again.
    await staff.getByRole("button", { name: /Later/ }).click();
    await staff.getByRole("button", { name: /Earlier/ }).click();
    await expect(card(staff, "Open studio").getByText(/^Request sent\./)).toBeVisible();
    await expect(staff.getByRole("button", { name: "Claim shift" })).toHaveCount(0);
    expect(await noOverflow(staff)).toBe(true);
    await capture(staff, "phone-my-shifts-claim");

    const competing = await f.call(ben.auth, "POST", "/operational-requests", {
      kind: "SHIFT_CLAIM",
      periodId: draft.id,
      shiftId: shiftId("Open studio"),
      publicationVersion: 1,
      policyDocumentId: null,
    });
    expect(competing.status).toBe(201);
    const submitted = await f.call(
      ben.auth,
      "POST",
      `/operational-requests/${competing.body.id}/submit`,
      { version: competing.body.version }
    );
    expect(submitted.status).toBe(201);

    const claimUrl = await staff.getByRole("link", { name: "Open request" }).getAttribute("href");
    await manager.goto(claimUrl!);
    await approve(manager);
    await expect(manager.getByText("Applied to the roster and published")).toBeVisible();
    await capture(manager, "desktop-claim-applied");

    await manager.goto(`/requests/${competing.body.id}`);
    await approve(manager);
    await expect(
      manager.getByText("The roster was republished after the request was made.")
    ).toBeVisible();

    const roster = await f.roster(draft.id);
    expect(roster.publishedVersion).toBe(2);
    expect(roster.shifts.find((shift) => shift.label === "Open studio")?.staffId).toBe(
      lena.staffId
    );
  });

  await test.step("a swap exchanges both shifts in one new publication", async () => {
    await staff.reload();
    await expect(card(staff, "Open studio").getByText("New", { exact: true })).toBeVisible();
    await card(staff, "Front desk").getByRole("button", { name: "Request swap" }).click();
    const dialog = staff.getByRole("dialog", { name: "Request a swap" });
    await dialog.getByLabel("Colleague").selectOption({ label: "Ben" });
    await dialog.getByLabel("In return (optional)").selectOption({ value: shiftId("Closing") });
    await dialog.getByRole("button", { name: "Send request" }).click();
    await expect(dialog.getByText(/^Request sent\./)).toBeVisible();
    await capture(staff, "phone-swap-sent");
    const swapUrl = await dialog.getByRole("link", { name: "Open request" }).getAttribute("href");

    // The requester can follow the request but cannot decide it.
    await staff.goto(swapUrl!);
    await expect(staff.getByText("Submitted for review", { exact: true })).toBeVisible();
    await expect(staff.getByRole("button", { name: "Approve request" })).toHaveCount(0);

    await manager.goto(swapUrl!);
    await expect(manager.getByText("Takes the shift")).toBeVisible();
    await approve(manager);
    await expect(manager.getByText("Applied to the roster and published")).toBeVisible();

    const roster = await f.roster(draft.id);
    expect(roster).toMatchObject({ publishedVersion: 3, hasUnpublishedChanges: false });
    expect(roster.shifts.find((shift) => shift.label === "Front desk")?.staffId).toBe(ben.staffId);
    expect(roster.shifts.find((shift) => shift.label === "Closing")?.staffId).toBe(lena.staffId);

    await staff.goto("/shifts/me");
    await expect(card(staff, "Closing").getByText("New", { exact: true })).toBeVisible();
    await expect(staff.getByText("Removed since the previous version")).toBeVisible();
    expect(await noOverflow(staff)).toBe(true);
    await capture(staff, "phone-after-swap");
  });

  await test.step("staff cannot read or change rosters", async () => {
    expect((await f.call(lena.auth, "GET", `/shifts/periods/${draft.id}`)).status).toBe(403);
    expect((await f.call(lena.auth, "GET", `/shifts/periods/${draft.id}/coverage`)).status).toBe(
      403
    );
    await staff.goto(`/shifts/rosters/${draft.id}`);
    await expect(staff.getByRole("alert")).toBeVisible();
    await expect(staff.getByRole("button", { name: "Add shift" })).toHaveCount(0);
  });

  await staff.context().close();
  await manager.context().close();
});
