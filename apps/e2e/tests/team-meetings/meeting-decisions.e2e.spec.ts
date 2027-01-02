import { expect, test, type Page } from "@playwright/test";
import type {
  EmployeeTask,
  MeetingActionList,
  TaskContext,
  TeamMeetingDetail,
} from "@corely/contracts";
import { closePrisma } from "../directory/helpers/db.ts";
import { captureFullPage, inDays, openAs, teamMeetingsFixture } from "./team-meetings-fixture.ts";

const phone = { width: 390, height: 844 };
const desktop = { width: 1440, height: 900 };

const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const notice = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });
const heading = (page: Page, name: string, level = 1) =>
  page.getByRole("heading", { level, name, exact: true });
const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true });
const followUps = (page: Page) => page.getByRole("region", { name: "Follow-up tasks" });
/** One entry of the Follow-up tasks section. */
const followUp = (page: Page, title: string) =>
  followUps(page).getByRole("listitem").filter({ hasText: title });
/** One task on the Tasks page, with its context panel. */
const taskRow = (page: Page, title: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("article", { name: title }) });

const weekly = "Weekly operations sync";
const review = "Warehouse layout review";
const delays = "Delivery delays in week 2";
const cover = "Holiday cover for the front desk";
const coffee = "New coffee machine for the break room";

const reported = "Late shipments are reported in the ops channel the same day.";
const carrierDraft = "Carla calls the carrier on Monday.";
const carrier = "Carla calls the carrier by Tuesday noon.";
const desk = "Arne covers the front desk from 24 to 31 December.";
const deskCorrection = "Arne covers until 30 December; Olivia takes 31 December.";

const callCarrier = "Call the carrier about the late shipments";
const rota = "Publish the holiday rota";
const labels = "Order replacement pallet labels";
const handover = "Hand the front desk over on 30 December";
const markings = "Repaint the aisle markings";

const hiddenTask =
  "A follow-up task exists. You do not have access to Tasks, so you cannot see it.";

function itemId(meeting: TeamMeetingDetail, title: string): string {
  const item = meeting.agenda.find((entry) => entry.title === title);
  if (!item) {
    throw new Error(`No agenda item "${title}"`);
  }
  return item.id;
}

function decisionId(meeting: TeamMeetingDetail, text: string): string {
  const decision = meeting.decisions.find((entry) => entry.text === text);
  if (!decision) {
    throw new Error(`No decision "${text}"`);
  }
  return decision.id;
}

/** The id Tasks gave the follow-up task with this title. */
function taskId(list: MeetingActionList, title: string): string {
  for (const { task } of list.items) {
    if (task.availability === "available" && task.title === title) {
      return task.taskId;
    }
  }
  throw new Error(`No follow-up task "${title}"`);
}

test.afterAll(closePrisma);

test("decisions, closing, corrections and follow-up tasks of a meeting", async ({
  browser,
  request,
}, testInfo) => {
  const f = await teamMeetingsFixture(request, { tasks: true });
  // Attends the meeting, but the role carries no Tasks permission.
  const reader = await f.addParticipant("Rita Reader", "Meeting participant");
  const capture = (page: Page, name: string) =>
    captureFullPage(page, testInfo.outputPath(`${name}.png`));

  const created = await f.createMeeting({
    title: weekly,
    startsAt: inDays(3, 8, 30),
    durationMinutes: 45,
    organizerStaffId: f.staff.organizer,
    participantStaffIds: [f.staff.organizer, f.staff.attendee, f.staff.colleague, reader.staffId],
  });
  const path = `/team-meetings/${created.id}`;
  await f.addItem(f.organizer, created.id, {
    title: delays,
    ownerStaffId: f.staff.colleague,
    notes: "Two supplier shipments arrived late.",
  });
  const withAgenda = await f.addItem(f.organizer, created.id, {
    title: cover,
    ownerStaffId: f.staff.attendee,
  });
  await f.addItem(f.attendee, created.id, { title: coffee });
  // Any participant records a decision, not only the organizer.
  await f.send<TeamMeetingDetail>(f.attendee, "POST", `${path}/decisions`, {
    agendaItemId: itemId(withAgenda, delays),
    text: reported,
  });
  const actions = () => f.get<MeetingActionList>(f.organizer, `${path}/actions`);

  const organizer = await openAs(browser, f.organizer, desktop);
  const attendee = await openAs(browser, f.attendee, desktop);

  await test.step("the organizer records decisions under accepted items and edits one", async () => {
    await organizer.goto(path);
    await expect(heading(organizer, weekly)).toBeVisible();
    await expect(organizer.getByText("Recorded by Arne Attendee")).toBeVisible();
    // A suggestion has no decisions until it is accepted.
    await expect(button(organizer, `Record decision: ${coffee}`)).toHaveCount(0);

    await button(organizer, `Record decision: ${delays}`).click();
    const record = organizer.getByRole("form", { name: `Record decision: ${delays}` });
    await record.getByRole("button", { name: "Record decision" }).click();
    await expect(record.getByRole("alert")).toHaveText("Enter what was decided.");
    await record.getByLabel("Decision", { exact: true }).fill(carrierDraft);
    await record.getByRole("button", { name: "Record decision" }).click();
    await expect(notice(organizer, "Saved.")).toBeVisible();
    await expect(organizer.getByText(carrierDraft)).toBeVisible();

    await button(organizer, `Record decision: ${cover}`).click();
    const second = organizer.getByRole("form", { name: `Record decision: ${cover}` });
    await second.getByLabel("Decision", { exact: true }).fill(desk);
    await second.getByRole("button", { name: "Record decision" }).click();
    await expect(organizer.getByRole("list", { name: `Decisions: ${cover}` })).toContainText(desk);

    await button(organizer, `Edit decision: ${carrierDraft}`).click();
    const edit = organizer.getByRole("form", { name: `Edit decision: ${delays}` });
    await expect(edit.getByLabel("Decision", { exact: true })).toHaveValue(carrierDraft);
    await edit.getByLabel("Decision", { exact: true }).fill(carrier);
    await edit.getByRole("button", { name: "Save decision" }).click();
    await expect(notice(organizer, "Saved.")).toBeVisible();

    const decided = organizer.getByRole("list", { name: `Decisions: ${delays}` });
    await expect(decided.getByText(carrier)).toBeVisible();
    await expect(decided.getByText(carrierDraft)).toHaveCount(0);
    await expect(decided).toContainText("Recorded by Olivia Organizer");
    await expect(decided).toContainText("Last changed:");
    // The organizer edits every decision, also the one the attendee recorded.
    await expect(button(organizer, `Edit decision: ${reported}`)).toBeVisible();
    await capture(organizer, "desktop-en-detail-decisions");
  });

  await test.step("the organizer creates follow-up tasks from a decision and from an item", async () => {
    await expect(followUps(organizer).getByText("No follow-up tasks yet.")).toBeVisible();
    await button(organizer, `Create task: ${carrier}`).click();
    const form = organizer.getByRole("form", { name: "Create task" });
    await expect(form.getByLabel("Belongs to")).toHaveValue(
      `decision:${decisionId(await f.getMeeting(f.organizer, created.id), carrier)}`
    );
    await form.getByRole("button", { name: "Create task" }).click();
    await expect(form.getByRole("alert")).toContainText("Enter a title, choose what the task");
    await form.getByLabel("Task title").fill(callCarrier);
    await form.getByLabel("Assigned to").selectOption({ label: "Arne Attendee" });
    await form.getByLabel("Due (optional)").fill(inDays(5, 10).slice(0, 16));
    await expect(form.getByRole("alert")).toHaveCount(0);
    await capture(organizer, "desktop-en-follow-up-create");
    await form.getByRole("button", { name: "Create task" }).click();
    await expect(notice(organizer, "The task was created in Tasks.")).toBeVisible();

    // The second one comes from the agenda item itself and has no due date.
    await button(organizer, `Create task: ${cover}`).click();
    await expect(form.getByLabel("Belongs to")).toHaveValue(`item:${itemId(withAgenda, cover)}`);
    await form.getByLabel("Task title").fill(rota);
    await form.getByLabel("Assigned to").selectOption({ label: "Carla Colleague" });
    await form.getByRole("button", { name: "Create task" }).click();
    await expect(notice(organizer, "The task was created in Tasks.")).toBeVisible();

    const first = followUp(organizer, callCarrier);
    await expect(first.getByRole("link", { name: callCarrier })).toBeVisible();
    await expect(first).toContainText("Open");
    await expect(first).toContainText(/Assigned to Arne Attendee · Due .+10:00/);
    await expect(first).toContainText(`Decision: ${carrier}`);
    const other = followUp(organizer, rota);
    await expect(other).toContainText("Open");
    await expect(other).toContainText("Assigned to Carla Colleague · No due date");
    await expect(other).toContainText(`Agenda item: ${cover}`);
    // The decision and the item say that follow-up exists.
    await expect(organizer.getByText("Follow-up tasks: 1")).toHaveCount(2);
    await capture(organizer, "desktop-en-follow-ups");
  });

  await test.step("the assignee finds the task in Tasks with the meeting as its source", async () => {
    await attendee.goto("/tasks");
    await expect(heading(attendee, "Daily Work")).toBeVisible();
    const row = taskRow(attendee, callCarrier);
    await expect(row.getByRole("article")).toContainText("Open");
    await expect(row.getByRole("article")).toContainText("Arne Attendee");
    // The task assigned to someone else is not the attendee's work.
    await expect(attendee.getByRole("article", { name: rota })).toHaveCount(0);
    await row.getByText("Task context", { exact: true }).click();
    const source = row.getByRole("link", { name: "Meeting", exact: true });
    await expect(source).toHaveAttribute("href", new RegExp(`^/team-meetings/${created.id}\\?`));
    await capture(attendee, "desktop-en-tasks-assignee");
    await source.click();
    await expect(heading(attendee, weekly)).toBeVisible();
  });

  await test.step("completing the task in Tasks shows on the meeting and changes no meeting", async () => {
    const before = await f.getMeeting(f.organizer, created.id);
    await attendee.goto("/tasks");
    const task = taskRow(attendee, callCarrier).getByRole("article");
    await task.getByRole("button", { name: "Complete", exact: true }).click();
    await expect(notice(attendee, "Task saved.")).toBeVisible();
    await expect(task).toContainText("Completed");
    await expect(task.getByRole("button", { name: "Reopen", exact: true })).toBeVisible();
    await capture(attendee, "desktop-en-tasks-completed");

    await organizer.reload();
    await expect(followUp(organizer, callCarrier)).toContainText("Done");
    await expect(followUp(organizer, rota)).toContainText("Open");
    expect(await f.getMeeting(f.organizer, created.id)).toEqual(before);
    await capture(organizer, "desktop-en-follow-up-completed");
  });

  await test.step("an existing task is linked by its address in Tasks", async () => {
    const existing = await f.send<EmployeeTask>(f.organizer, "POST", "/tasks", {
      title: labels,
      ownerStaffId: f.staff.colleague,
      dueAt: inDays(9, 15),
    });
    await button(organizer, "Link existing task").click();
    const form = organizer.getByRole("form", { name: "Link existing task" });
    await form.getByLabel("Task link or ID").fill("not a task");
    await form.getByRole("button", { name: "Link task" }).click();
    await expect(form.getByRole("alert")).toContainText("Paste the address or the ID of a task");
    await form
      .getByLabel("Task link or ID")
      .fill(`${new URL(organizer.url()).origin}/tasks?task=${existing.id}`);
    await form.getByLabel("Belongs to").selectOption({ label: delays });
    await capture(organizer, "desktop-en-follow-up-link");
    await form.getByRole("button", { name: "Link task" }).click();
    await expect(notice(organizer, "The task was linked to this meeting.")).toBeVisible();
    const linked = followUp(organizer, labels);
    await expect(linked.getByRole("link", { name: labels })).toHaveAttribute(
      "href",
      `/tasks?task=${existing.id}`
    );
    await expect(linked).toContainText("Assigned to Carla Colleague · Due ");
    await expect(linked).toContainText(`Agenda item: ${delays}`);
    expect(taskId(await actions(), labels)).toBe(existing.id);
  });

  await test.step("the organizer closes the meeting; it is read-only afterwards", async () => {
    await button(organizer, "Close meeting").click();
    const dialog = organizer.getByRole("alertdialog", { name: "Close this meeting?" });
    await expect(dialog).toContainText("Closing cannot be undone.");
    await capture(organizer, "desktop-en-close-dialog");
    await dialog.getByRole("button", { name: "Close meeting" }).click();
    await expect(notice(organizer, "The meeting is closed.")).toBeVisible();
    await expect(organizer.getByText("Closed", { exact: true })).toBeVisible();
    await expect(organizer.getByText(/Closed on .+\. The details, agenda and/)).toBeVisible();

    for (const name of ["Edit details", "Close meeting", "Add item", "Suggest an item"]) {
      await expect(button(organizer, name)).toHaveCount(0);
    }
    await expect(
      organizer.getByRole("button", {
        name: /^(Record decision|Edit decision|Edit|Remove|Accept|Mark done|Mark not done|Move up|Move down):/,
      })
    ).toHaveCount(0);
    // What stays: the next meeting, deletion, corrections and follow-up.
    await expect(button(organizer, "Start next meeting")).toBeVisible();
    await expect(button(organizer, "Delete meeting")).toBeVisible();
    await expect(button(organizer, `Add correction: ${carrier}`)).toBeVisible();
    await expect(organizer.getByText(carrier, { exact: true })).toBeVisible();
    await capture(organizer, "desktop-en-detail-closed");

    // The server refuses the change as well, for the organizer and for a manager.
    const closed = await f.getMeeting(f.organizer, created.id);
    expect(closed.status).toBe("CLOSED");
    for (const actor of [f.organizer, f.manager]) {
      const refused = await f.send<{ code?: string }>(
        actor,
        "PATCH",
        `${path}/decisions/${decisionId(closed, carrier)}`,
        { text: "Changed after closing", expectedVersion: closed.version },
        409
      );
      expect(refused.code).toBe("TeamMeetings:MEETING_CLOSED");
    }
    expect(await f.getMeeting(f.organizer, created.id)).toEqual(closed);
  });

  await test.step("a participant adds a correction; the original stays", async () => {
    await attendee.goto(path);
    await expect(attendee.getByText("Closed", { exact: true })).toBeVisible();
    await expect(button(attendee, "Suggest an item")).toHaveCount(0);
    await expect(attendee.getByRole("button", { name: /^(Record|Edit) decision:/ })).toHaveCount(0);
    await button(attendee, `Add correction: ${desk}`).click();
    const form = attendee.getByRole("form", { name: `Add correction: ${cover}` });
    await expect(
      form.getByText("The decision stays on the record as it was written.")
    ).toBeVisible();
    await form.getByLabel("Correction", { exact: true }).fill(deskCorrection);
    await form.getByRole("button", { name: "Add correction" }).click();
    await expect(notice(attendee, "Saved.")).toBeVisible();

    const decided = attendee.getByRole("list", { name: `Decisions: ${cover}` });
    await expect(decided.getByText(desk, { exact: true })).toBeVisible();
    await expect(decided.getByText("Corrected", { exact: true })).toBeVisible();
    const correction = decided.getByRole("list", { name: "Correction" });
    await expect(correction).toContainText(deskCorrection);
    await expect(correction).toContainText("Correction by Arne Attendee");
    // The attendee sees the tasks of the meeting, but may not create one.
    await expect(followUp(attendee, rota)).toContainText("Assigned to Carla Colleague");
    await expect(button(attendee, /^Create task/)).toHaveCount(0);
    await capture(attendee, "desktop-en-detail-correction");

    const stored = await f.getMeeting(f.organizer, created.id);
    expect(stored.decisions.map((entry) => entry.text)).toEqual([
      reported,
      carrier,
      desk,
      deskCorrection,
    ]);
    expect(stored.decisions[3].correctsDecisionId).toBe(decisionId(stored, desk));
  });

  await test.step("follow-up is still added after closing and changes no decision", async () => {
    const before = await f.getMeeting(f.organizer, created.id);
    await organizer.reload();
    // The task belongs to the entry that holds now, which is the correction.
    await button(organizer, `Create task: ${deskCorrection}`).click();
    const form = organizer.getByRole("form", { name: "Create task" });
    await expect(form.getByLabel("Belongs to")).toHaveValue(
      `decision:${decisionId(before, deskCorrection)}`
    );
    await form.getByLabel("Task title").fill(handover);
    await form.getByLabel("Assigned to").selectOption({ label: "Arne Attendee" });
    await form.getByRole("button", { name: "Create task" }).click();
    await expect(notice(organizer, "The task was created in Tasks.")).toBeVisible();
    await expect(followUp(organizer, handover)).toContainText(`Decision: ${deskCorrection}`);
    await expect(followUps(organizer).getByRole("listitem")).toHaveCount(4);

    const after = await f.getMeeting(f.organizer, created.id);
    expect(after.status).toBe("CLOSED");
    expect(after.decisions).toEqual(before.decisions);
    expect(after.actionCount).toBe(4);
    await capture(organizer, "desktop-en-detail-closed-follow-up");
  });

  await test.step("a participant without Tasks access learns only that follow-up exists", async () => {
    const page = await openAs(browser, reader.actor, desktop);
    await page.goto(path);
    await expect(heading(page, weekly)).toBeVisible();
    await expect(page.getByText(carrier, { exact: true })).toBeVisible();
    await expect(followUps(page).getByRole("listitem")).toHaveCount(4);
    await expect(followUps(page).getByText(hiddenTask)).toHaveCount(4);
    // What the task belongs to is part of the meeting and stays visible.
    await expect(followUps(page)).toContainText(`Decision: ${carrier}`);
    for (const title of [callCarrier, rota, labels, handover]) {
      await expect(page.getByText(title)).toHaveCount(0);
    }
    await expect(followUps(page).getByRole("link")).toHaveCount(0);
    await expect(followUps(page)).not.toContainText("Assigned to");
    await expect(page.getByText("Creating follow-up tasks needs access to Tasks.")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^(Create task|Link existing task)/ })
    ).toHaveCount(0);
    await capture(page, "desktop-en-detail-no-tasks-access");
    const served = await f.get<MeetingActionList>(reader.actor, `${path}/actions`);
    expect(served.items.map((action) => action.task)).toEqual(
      served.items.map(() => ({ availability: "unavailable" }))
    );
    await page.context().close();
  });

  // A second meeting, still open, with one decision and one task for the attendee.
  const second = await f.createMeeting({
    title: review,
    startsAt: inDays(7, 12),
    organizerStaffId: f.staff.organizer,
    participantStaffIds: [f.staff.organizer, f.staff.attendee],
  });
  const secondPath = `/team-meetings/${second.id}`;
  const secondAgenda = await f.addItem(f.organizer, second.id, { title: "Aisle markings" });
  const secondDecided = await f.send<TeamMeetingDetail>(
    f.organizer,
    "POST",
    `${secondPath}/decisions`,
    { agendaItemId: itemId(secondAgenda, "Aisle markings"), text: "Repaint aisles 3 and 4." }
  );
  const kept = taskId(
    await f.send<MeetingActionList>(f.organizer, "POST", `${secondPath}/actions`, {
      title: markings,
      ownerStaffId: f.staff.attendee,
      decisionId: secondDecided.decisions[0].id,
    }),
    markings
  );
  const context = () => f.get<TaskContext>(f.attendee, `/tasks/${kept}/context`);

  await test.step("the list shows the closed meeting and the decision and follow-up counts", async () => {
    await organizer.goto("/team-meetings");
    await expect(heading(organizer, "Meetings")).toBeVisible();
    await expect(organizer.getByRole("columnheader", { name: "Decisions" })).toBeVisible();
    await expect(organizer.getByRole("columnheader", { name: "Follow-up tasks" })).toBeVisible();
    const closedRow = organizer.getByRole("row").filter({ hasText: weekly });
    await expect(closedRow.getByText("Closed", { exact: true })).toBeVisible();
    // Three decisions and one correction; four tasks.
    await expect(closedRow.getByRole("cell").nth(5)).toHaveText("4");
    await expect(closedRow.getByRole("cell").nth(6)).toHaveText("4");
    const openRow = organizer.getByRole("row").filter({ hasText: review });
    await expect(openRow.getByText("Closed", { exact: true })).toHaveCount(0);
    await expect(openRow.getByRole("cell").nth(5)).toHaveText("1");
    await expect(openRow.getByRole("cell").nth(6)).toHaveText("1");
    await capture(organizer, "desktop-en-list-closed");
  });

  await test.step("German and Vietnamese render the closed meeting on a phone", async () => {
    const copy = {
      de: { closed: "Abgeschlossen", decisions: "Beschlüsse", followUps: "Folgeaufgaben" },
      vi: { closed: "Đã đóng", decisions: "Quyết định", followUps: "Công việc theo dõi" },
    };
    const words = {
      de: { corrected: "Korrigiert", by: "Korrektur von Arne Attendee", done: "Erledigt" },
      vi: { corrected: "Đã đính chính", by: "Đính chính bởi Arne Attendee", done: "Xong" },
    };
    for (const language of ["de", "vi"] as const) {
      const page = await openAs(browser, f.organizer, phone, language);
      await page.goto(path);
      await expect(heading(page, weekly)).toBeVisible();
      await expect(page.getByText(copy[language].closed, { exact: true })).toBeVisible();
      await expect(heading(page, copy[language].decisions, 4)).toHaveCount(2);
      await expect(heading(page, copy[language].followUps, 2)).toBeVisible();
      await expect(page.getByText(words[language].corrected, { exact: true })).toBeVisible();
      await expect(page.getByText(words[language].by)).toBeVisible();
      const tasks = page.getByRole("region", { name: copy[language].followUps });
      await expect(tasks.getByRole("listitem")).toHaveCount(4);
      await expect(
        tasks.getByRole("listitem").filter({ hasText: callCarrier }).getByText(words[language].done)
      ).toBeVisible();
      expect(await noOverflow(page)).toBe(true);
      await capture(page, `mobile-${language}-detail-closed`);
      await page.context().close();
    }
  });

  await test.step("deleting a meeting keeps its follow-up task in Tasks", async () => {
    expect((await context()).sources).toEqual([
      { kind: "meeting", id: second.id, status: "available" },
    ]);
    await organizer.goto(secondPath);
    await expect(followUp(organizer, markings)).toContainText("Assigned to Arne Attendee");
    await button(organizer, "Delete meeting").click();
    const dialog = organizer.getByRole("alertdialog", { name: "Delete this meeting?" });
    await expect(dialog).toContainText(`“${review}” is deleted with its agenda and decisions.`);
    await expect(dialog).toContainText("Its follow-up tasks stay in Tasks");
    await capture(organizer, "desktop-en-delete-dialog");
    await dialog.getByRole("button", { name: "Delete meeting" }).click();

    await expect(organizer).toHaveURL(/\/team-meetings$/);
    await expect(organizer.getByText("The meeting was deleted.")).toBeVisible();
    await expect(organizer.getByRole("link", { name: weekly, exact: true })).toBeVisible();
    await expect(organizer.getByRole("link", { name: review })).toHaveCount(0);
    await capture(organizer, "desktop-en-list-after-delete");
    await organizer.goto(secondPath);
    await expect(organizer.getByRole("alert")).toContainText("This meeting does not exist");

    // Tasks still holds the task, unchanged, and without the meeting as a source.
    const task = await f.get<EmployeeTask>(f.attendee, `/tasks/${kept}`);
    expect(task).toMatchObject({
      title: markings,
      status: "OPEN",
      ownerStaffId: f.staff.attendee,
    });
    expect((await context()).sources).toEqual([]);
    await attendee.goto(`/tasks?task=${kept}`);
    const row = taskRow(attendee, markings);
    await expect(row.getByRole("article")).toContainText("Open");
    await row.getByText("Task context", { exact: true }).click();
    await expect(row.getByText("No task context yet.")).toBeVisible();
    await expect(row.getByRole("link", { name: "Meeting" })).toHaveCount(0);
    await capture(attendee, "desktop-en-tasks-after-delete");
  });
});
