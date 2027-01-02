import { expect, test, type Page } from "@playwright/test";
import { closePrisma } from "../directory/helpers/db.ts";
import { inDays, openAs, teamMeetingsFixture } from "./team-meetings-fixture.ts";

const phone = { width: 390, height: 844 };
const desktop = { width: 1440, height: 900 };

const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const saved = (page: Page) => page.getByRole("status").filter({ hasText: "Saved." });
const heading = (page: Page, name: string, level = 1) =>
  page.getByRole("heading", { level, name, exact: true });

const weekly = "Weekly operations sync";
/** When a manager moves the meeting, and how the date field shows it in the browser's timezone. */
const moved = inDays(3, 9);
const movedLocal = new Date(moved)
  .toLocaleString("sv-SE", { timeZone: "Europe/Berlin" })
  .slice(0, 16)
  .replace(" ", "T");
const delays = "Delivery delays in week 2";
const cover = "Holiday cover for the front desk";
const followUp = "Follow-up on open actions";
const coffee = "New coffee machine for the break room";

test.afterAll(closePrisma);

test("an organizer records a meeting and its agenda; a participant suggests; others are kept out", async ({
  browser,
  request,
}, testInfo) => {
  const f = await teamMeetingsFixture(request);
  /**
   * The app shell scrolls inside `<main>`, so the document never grows and a full-page shot would
   * stop at the window. The window is made as tall as the page content for the shot.
   */
  async function capture(page: Page, name: string) {
    const size = page.viewportSize();
    const hidden = await page.evaluate(() =>
      Math.max(
        0,
        ...[...document.querySelectorAll("main *")]
          .filter(
            (element) =>
              element.clientHeight > innerHeight / 2 &&
              /auto|scroll/.test(getComputedStyle(element).overflowY)
          )
          .map((element) => element.scrollHeight - element.clientHeight)
      )
    );
    if (size && hidden > 0) {
      await page.setViewportSize({ width: size.width, height: size.height + hidden });
    }
    await page.screenshot({
      path: testInfo.outputPath(`${name}.png`),
      fullPage: true,
      // Buttons fade back in after a command; wait for that instead of catching them mid-way.
      animations: "disabled",
    });
    if (size && hidden > 0) {
      await page.setViewportSize(size);
    }
  }

  const organizer = await openAs(browser, f.organizer, desktop);

  await test.step("the list is empty before the first meeting", async () => {
    await organizer.goto("/team-meetings");
    await expect(heading(organizer, "Meetings")).toBeVisible();
    await expect(organizer.getByText("No upcoming meetings")).toBeVisible();
    await expect(organizer.getByRole("link", { name: "New meeting" })).toBeVisible();
    // The sidebar holds this app's menu and the shared links, not the menus of other apps.
    await expect(organizer.getByRole("link", { name: "All apps" })).toBeVisible();
    await expect(organizer.getByRole("link", { name: "Meetings", exact: true })).toBeVisible();
    for (const other of ["Dashboard", "Today", "Expenses"]) {
      await expect(organizer.getByRole("link", { name: other, exact: true })).toHaveCount(0);
    }
    await capture(organizer, "desktop-en-list-empty");
  });

  await test.step("the create form rejects an incomplete meeting, then creates it", async () => {
    await organizer.getByRole("link", { name: "New meeting" }).click();
    await expect(heading(organizer, "New meeting")).toBeVisible();
    await expect(organizer.getByText("You organize the meetings you create.")).toBeVisible();
    await organizer.getByLabel("Title", { exact: true }).fill("Quarterly planning");
    await organizer.getByLabel("Duration in minutes (optional)").fill("2");
    await organizer.getByRole("checkbox", { name: "Carla Colleague" }).check();
    await organizer.getByRole("button", { name: "Create meeting" }).click();
    await expect(organizer.getByRole("alert")).toContainText("Enter a title, a date and time");
    await capture(organizer, "desktop-en-create-validation");
    await organizer.getByLabel("Date and time").fill(inDays(14, 9).slice(0, 16));
    await organizer.getByLabel("Duration in minutes (optional)").fill("90");
    await organizer.getByRole("button", { name: "Create meeting" }).click();
    await expect(heading(organizer, "Quarterly planning")).toBeVisible();
    await expect(organizer.getByText("Participants (2)")).toBeVisible();
    await expect(
      organizer.getByText("Nothing is on the agenda yet. Add the first item.")
    ).toBeVisible();
  });

  // The rest of the data comes through the API: the manager schedules, the people add items.
  const everyone = [f.staff.organizer, f.staff.attendee, f.staff.colleague];
  const meeting = await f.createMeeting({
    title: weekly,
    startsAt: inDays(3, 8, 30),
    durationMinutes: 45,
    organizerStaffId: f.staff.organizer,
    participantStaffIds: everyone,
  });
  await f.addItem(f.organizer, meeting.id, {
    title: delays,
    ownerStaffId: f.staff.colleague,
    notes: "Two supplier shipments arrived late.\nAgree who calls the carrier and by when.",
  });
  await f.addItem(f.organizer, meeting.id, { title: cover, ownerStaffId: f.staff.attendee });
  await f.addItem(f.organizer, meeting.id, { title: followUp });
  await f.addItem(f.attendee, meeting.id, {
    title: coffee,
    notes: "The quote is with facilities.",
  });
  // The attendee is not invited to this one.
  const closed = await f.createMeeting({
    title: "Warehouse layout review",
    startsAt: inDays(7, 12),
    organizerStaffId: f.staff.organizer,
    participantStaffIds: [f.staff.organizer, f.staff.colleague],
  });
  const detailUrl = `/team-meetings/${meeting.id}`;

  await test.step("the organizer sees owners, notes and a suggestion, and marks an item done", async () => {
    await organizer.goto(detailUrl);
    await expect(heading(organizer, weekly)).toBeVisible();
    await expect(organizer.getByText("Participants (3)")).toBeVisible();
    await expect(organizer.getByText("Led by Carla Colleague")).toBeVisible();
    await expect(organizer.getByText("Agree who calls the carrier and by when.")).toBeVisible();
    await expect(organizer.getByText("Suggested by Arne Attendee")).toBeVisible();
    await expect(organizer.getByRole("button", { name: `Accept: ${coffee}` })).toBeVisible();
    // A suggestion cannot be finished before it is accepted.
    await expect(organizer.getByRole("button", { name: `Mark done: ${coffee}` })).toHaveCount(0);
    await organizer.getByRole("button", { name: `Mark done: ${followUp}`, exact: true }).click();
    await expect(saved(organizer)).toBeVisible();
    await expect(
      organizer.getByRole("button", { name: `Mark not done: ${followUp}` })
    ).toBeVisible();
    await expect(organizer.getByRole("button", { name: `Move up: ${delays}` })).toBeDisabled();
    await organizer.getByRole("button", { name: `Move down: ${followUp}` }).click();
    await expect(
      organizer.getByRole("status").filter({ hasText: "is now item 4 of 4" })
    ).toBeAttached();
    await expect(organizer.getByRole("button", { name: `Move down: ${followUp}` })).toBeDisabled();
    await capture(organizer, "desktop-en-detail-organizer");
  });

  await test.step("the list shows the upcoming meetings with agenda progress", async () => {
    await organizer.goto("/team-meetings");
    await expect(organizer.getByRole("link", { name: "Quarterly planning" })).toBeVisible();
    await expect(organizer.getByRole("link", { name: "Warehouse layout review" })).toBeVisible();
    const row = organizer.getByRole("row").filter({ hasText: weekly });
    await expect(row).toContainText("Olivia Organizer");
    await expect(row).toContainText("3 of 4 open");
    await expect(row).toContainText("45 min");
    await capture(organizer, "desktop-en-list");
  });

  await test.step("a stale edit is refused, and a reload keeps what was entered", async () => {
    await organizer.goto(detailUrl);
    await organizer.getByRole("button", { name: "Edit details" }).click();
    await expect(organizer.getByRole("checkbox", { name: "Arne Attendee" })).toBeChecked();
    // Meanwhile a manager moves the meeting by half an hour.
    const current = await f.getMeeting(f.manager, meeting.id);
    await f.updateMeeting(f.manager, meeting.id, {
      title: weekly,
      startsAt: moved,
      durationMinutes: 45,
      organizerStaffId: f.staff.organizer,
      participantStaffIds: everyone,
      expectedVersion: current.version,
    });
    await organizer.getByLabel("Duration in minutes (optional)").fill("30");
    await organizer.getByRole("button", { name: "Save changes" }).click();
    await expect(organizer.getByRole("alert")).toContainText("Someone else changed this meeting.");
    await capture(organizer, "desktop-en-edit-conflict");
    await organizer.getByRole("button", { name: "Reload" }).click();
    await expect(organizer.getByRole("alert")).toHaveCount(0);
    await expect(organizer.getByLabel("Duration in minutes (optional)")).toHaveValue("30");
    await expect(organizer.getByLabel("Date and time")).toHaveValue(movedLocal);
    await organizer.getByRole("button", { name: "Save changes" }).click();
    await expect(saved(organizer)).toBeVisible();
    await expect(organizer.getByText("30 min")).toBeVisible();
  });

  await test.step("the next meeting takes over the people and the unfinished items", async () => {
    await organizer.getByRole("button", { name: "Start next meeting" }).click();
    const dialog = organizer.getByRole("dialog", { name: "Start next meeting" });
    await expect(dialog.getByLabel("Date and time of the next meeting")).toHaveValue(
      new RegExp(`${movedLocal.slice(-6)}$`)
    );
    await capture(organizer, "desktop-en-copy-dialog");
    await dialog
      .getByLabel("Title (optional, otherwise the same as this meeting)")
      .fill("Weekly operations sync, week 3");
    await dialog.getByRole("button", { name: "Start next meeting" }).click();
    await expect(heading(organizer, "Weekly operations sync, week 3")).toBeVisible();
    await expect(organizer.getByRole("link", { name: "Previous meeting" })).toBeVisible();
    await expect(organizer.getByText("Participants (3)")).toBeVisible();
    await expect(heading(organizer, delays, 3)).toBeVisible();
    await expect(heading(organizer, followUp, 3)).toHaveCount(0);
    await capture(organizer, "desktop-en-detail-next-meeting");
  });

  await test.step("a participant suggests an item and cannot change the others", async () => {
    const attendee = await openAs(browser, f.attendee, desktop);
    await attendee.goto(detailUrl);
    await expect(heading(attendee, weekly)).toBeVisible();
    await expect(attendee.getByRole("button", { name: "Edit details" })).toHaveCount(0);
    await expect(attendee.getByRole("button", { name: "Start next meeting" })).toHaveCount(0);
    await expect(attendee.getByRole("button", { name: "Add item" })).toHaveCount(0);
    await expect(attendee.getByRole("button", { name: `Edit: ${delays}` })).toHaveCount(0);
    await expect(attendee.getByRole("button", { name: `Mark done: ${cover}` })).toHaveCount(0);
    await expect(attendee.getByRole("button", { name: /^Move (up|down):/ })).toHaveCount(0);
    await expect(attendee.getByRole("button", { name: `Edit: ${coffee}` })).toBeVisible();
    await expect(attendee.getByRole("button", { name: `Withdraw: ${coffee}` })).toBeVisible();
    await attendee.getByRole("button", { name: "Suggest an item" }).click();
    const form = attendee.getByRole("form", { name: "Suggest an item" });
    await form.getByLabel("Item", { exact: true }).fill("Parking permits for visitors");
    await form.getByLabel("Led by (optional)").selectOption({ label: "Arne Attendee" });
    await expect(form.getByText("The organizer decides whether your suggestion")).toBeVisible();
    await capture(attendee, "desktop-en-detail-participant-suggest");
    await form.getByRole("button", { name: "Suggest an item" }).click();
    await expect(saved(attendee)).toBeVisible();
    await expect(heading(attendee, "Parking permits for visitors", 3)).toBeVisible();
    await expect(attendee.getByText("Suggested by Arne Attendee")).toHaveCount(2);
    await capture(attendee, "desktop-en-detail-participant");

    // A meeting one does not attend answers like one that does not exist.
    await attendee.goto(`/team-meetings/${closed.id}`);
    await expect(attendee.getByRole("alert")).toContainText(
      "This meeting does not exist, or you are not one of its participants."
    );
    await expect(attendee.getByText("Warehouse layout review")).toHaveCount(0);
    await capture(attendee, "desktop-en-detail-not-found");
    await attendee.goto("/team-meetings");
    await expect(attendee.getByRole("link", { name: weekly, exact: true })).toBeVisible();
    await expect(attendee.getByRole("link", { name: "Warehouse layout review" })).toHaveCount(0);
    await attendee.context().close();
  });

  await test.step("an account without the Meetings permission is refused", async () => {
    const outsider = await openAs(browser, f.outsider, desktop);
    await outsider.goto("/team-meetings");
    await expect(outsider.getByRole("alert")).toContainText(
      "You do not have access to meetings in this workspace."
    );
    await expect(outsider.getByRole("link", { name: weekly })).toHaveCount(0);
    await capture(outsider, "desktop-en-list-denied");
    await outsider.goto(detailUrl);
    await expect(outsider.getByRole("alert")).toContainText("You do not have access to meetings");
    await expect(heading(outsider, weekly)).toHaveCount(0);
    await outsider.context().close();
  });

  await test.step("a manager without a staff profile chooses the organizer", async () => {
    const manager = await openAs(browser, f.manager, desktop);
    await manager.goto("/team-meetings/new");
    await expect(manager.getByLabel("Organizer", { exact: true })).toHaveValue("");
    await manager
      .getByLabel("Organizer", { exact: true })
      .selectOption({ label: "Carla Colleague" });
    await expect(manager.getByRole("checkbox", { name: "Carla Colleague" })).toHaveCount(0);
    await expect(manager.getByRole("checkbox", { name: "Olivia Organizer" })).toBeVisible();
    await capture(manager, "desktop-en-create-manager");
    await manager.context().close();
  });

  await test.step("German and Vietnamese render on a phone without horizontal overflow", async () => {
    const copy = {
      de: { title: "Besprechungen", agenda: "Tagesordnung", suggested: "Vorgeschlagen von" },
      vi: { title: "Cuộc họp", agenda: "Chương trình họp", suggested: "đề xuất" },
    };
    for (const language of ["de", "vi"] as const) {
      const page = await openAs(browser, f.organizer, phone, language);
      await page.goto("/team-meetings");
      await expect(heading(page, copy[language].title)).toBeVisible();
      await expect(page.getByRole("link", { name: weekly, exact: true })).toBeVisible();
      expect(await noOverflow(page)).toBe(true);
      await capture(page, `mobile-${language}-list`);
      await page.goto(detailUrl);
      await expect(heading(page, weekly)).toBeVisible();
      await expect(heading(page, copy[language].agenda, 2)).toBeVisible();
      await expect(page.getByText(copy[language].suggested).first()).toBeVisible();
      expect(await noOverflow(page)).toBe(true);
      await capture(page, `mobile-${language}-detail`);
      await page.context().close();
    }
  });
});
