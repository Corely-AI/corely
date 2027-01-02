import { expect, test, type Page } from "@playwright/test";
import type {
  EmployeeTask,
  ListNotificationsResponse,
  MeetingActionList,
  MeetingAgendaDraft,
  MeetingDecisionSearch,
  MeetingMinutesDraft,
  MeetingMinutesOverview,
  MeetingPreviousActions,
  NotificationIntentPayload,
  TeamMeetingDetail,
} from "@corely/contracts";
import { closePrisma, getPrisma } from "../directory/helpers/db.ts";
import { buildAuthHeaders } from "../helpers/auth.ts";
import { startModelStub, type ModelStub } from "./model-stub.ts";
import { captureFullPage, inDays, openAs, teamMeetingsFixture } from "./team-meetings-fixture.ts";

const apiUrl = process.env.API_URL ?? "http://localhost:3000";
/**
 * The API's `WORKER_API_SERVICE_TOKEN`. With it the run delivers the outbox through the API's
 * own endpoint and looks at the bell menu; without it that step is left out.
 */
const workerToken = process.env.TEAM_MEETINGS_WORKER_TOKEN;
const phone = { width: 390, height: 844 };
const desktop = { width: 1440, height: 900 };

const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const notice = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });
const heading = (page: Page, name: string, level = 1) =>
  page.getByRole("heading", { level, name, exact: true });
const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true });
const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
/** The entries the decision search found. */
const hits = (page: Page, name = "Decisions") =>
  page.getByRole("list", { name, exact: true }).getByRole("listitem");
const hit = (page: Page, decisionId: string) => page.locator(`#decision-hit-${decisionId}`);
const searchForm = (page: Page) => page.getByRole("search", { name: "Find a decision" });
const agendaDraft = (page: Page) => page.getByRole("group", { name: "Draft agenda — not saved" });
const minutesDraft = (page: Page) =>
  page.getByRole("group", { name: "Draft decisions and tasks — not saved" });

const weekly = "Weekly operations sync";
const next = "Weekly operations sync, week 3";
const review = "Warehouse layout review";
const onboarding = "Supplier onboarding check-in";

const delays = "Delivery delays in week 2";
const cover = "Holiday cover for the front desk";
const stock = "Pallet label stock";
const aisles = "Aisle markings";
const contact = "Named contact for new suppliers";

const reported = "Late shipments are reported in the ops channel the same day.";
const carrier = "Carla calls the carrier by Tuesday noon.";
const desk = "Arne covers the front desk from 24 to 31 December.";
const deskCorrection = "Arne covers until 30 December; Olivia takes 31 December.";
const repaint = "Repaint aisles 3 and 4 before the audit.";
const named = "Every new supplier gets a named contact within two working days.";

const callCarrier = "Call the carrier about the late shipments";
const rota = "Publish the holiday rota";
const labels = "Order replacement pallet labels";

// What the person wrote down during the next meeting; the drafts quote from it.
const coverNotes =
  "Arne covers 27 to 30 December. Olivia takes 31 December.\nThe rota must reach the team by Friday.";
const stockNotes =
  "Stock lasts two more weeks. Agreed to reorder 500 labels from the current supplier.\nCarla checks the delivery time.";

// What the stand-in model proposes. The last entry of each list has no source the API sent.
const draftedRota = "Holiday rota: is it published?";
const draftedLabels = "Pallet labels: has the order arrived?";
const draftedCover = "Front desk cover: confirm the dates";
const draftedStock = "Pallet label stock: who reorders?";
const inventedItem = "Budget for a second forklift";
const draftedDecision = "Arne covers the front desk from 27 to 30 December.";
const draftedReorder = "Reorder 500 pallet labels from the current supplier.";
const inventedDecision = "Switch to a cheaper label supplier next quarter.";
const draftedTask = "Send the holiday rota to the team";
const draftedCheck = "Check the delivery time for the labels";
const inventedTask = "Hire a temp for the front desk";

const manualDecision = "Labels are reordered when stock falls below two weeks.";
const manualTask = "Set a reorder reminder for pallet labels";
const unavailable = "Assistance is not available right now. You can enter everything by hand.";
const closing = "Next meeting: same day and time next week.";

type AgendaRecords = { records: Array<{ id: number; kind: string; text: string }> };
type NoteRecords = { records: Array<{ id: number; agendaItem: string; notes: string }> };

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

const sorted = (values: readonly string[]) => [...values].sort();

let model: ModelStub;
test.beforeAll(async () => {
  model = await startModelStub();
});
test.afterAll(async () => {
  await model.close();
  await closePrisma();
});

test("decision search, open follow-up, drafts from assistance and minutes", async ({
  browser,
  request,
}, testInfo) => {
  const f = await teamMeetingsFixture(request, { tasks: true, assistance: true });
  // Attends the weekly meeting only; the role carries no Tasks permission.
  const reader = await f.addParticipant("Rita Reader", "Meeting participant");
  // Attends the supplier check-in only.
  const newcomer = await f.addParticipant("Nora Newcomer", "Meeting newcomer");
  // A staff profile whose linked account may not use Meetings.
  const ottoStaffId = (
    await f.send<{ id: string }>(f.manager, "POST", "/people/staff", {
      displayName: "Otto Outsider",
      accountId: f.outsider.userId,
    })
  ).id;
  const capture = (page: Page, name: string) =>
    captureFullPage(page, testInfo.outputPath(`${name}.png`));
  const search = (actor: typeof f.organizer, query = "") =>
    f.get<MeetingDecisionSearch>(actor, `/team-meetings/decisions${query}`);

  // Three past meetings with decisions. The weekly one is closed and carries a correction.
  const created = await f.createMeeting({
    title: weekly,
    startsAt: inDays(-8, 8, 30),
    durationMinutes: 45,
    organizerStaffId: f.staff.organizer,
    participantStaffIds: [
      f.staff.organizer,
      f.staff.attendee,
      f.staff.colleague,
      reader.staffId,
      ottoStaffId,
    ],
  });
  const weeklyPath = `/team-meetings/${created.id}`;
  await f.addItem(f.organizer, created.id, {
    title: delays,
    ownerStaffId: f.staff.colleague,
    notes: "Two supplier shipments arrived late.",
  });
  await f.addItem(f.organizer, created.id, { title: cover, ownerStaffId: f.staff.attendee });
  const withAgenda = await f.addItem(f.organizer, created.id, { title: stock });
  await f.send(f.attendee, "POST", `${weeklyPath}/decisions`, {
    agendaItemId: itemId(withAgenda, delays),
    text: reported,
  });
  await f.send(f.organizer, "POST", `${weeklyPath}/decisions`, {
    agendaItemId: itemId(withAgenda, delays),
    text: carrier,
  });
  const decided = await f.send<TeamMeetingDetail>(f.organizer, "POST", `${weeklyPath}/decisions`, {
    agendaItemId: itemId(withAgenda, cover),
    text: desk,
  });
  await f.send(f.organizer, "POST", `${weeklyPath}/actions`, {
    title: callCarrier,
    ownerStaffId: f.staff.attendee,
    dueAt: inDays(2, 10),
    decisionId: decisionId(decided, carrier),
  });
  await f.send(f.organizer, "POST", `${weeklyPath}/actions`, {
    title: rota,
    ownerStaffId: f.staff.colleague,
    agendaItemId: itemId(withAgenda, cover),
  });
  const weeklyTasks = await f.send<MeetingActionList>(
    f.organizer,
    "POST",
    `${weeklyPath}/actions`,
    {
      title: labels,
      ownerStaffId: f.staff.colleague,
      agendaItemId: itemId(withAgenda, stock),
    }
  );
  // The first item was finished; the other two stay open and move on to the next meeting.
  const discussed = await f.getMeeting(f.organizer, created.id);
  await f.updateItem(f.organizer, created.id, itemId(discussed, delays), {
    title: delays,
    ownerStaffId: f.staff.colleague,
    notes: "Two supplier shipments arrived late.",
    done: true,
    expectedVersion: discussed.version,
  });
  await f.send(f.organizer, "POST", `${weeklyPath}/close`, {
    expectedVersion: (await f.getMeeting(f.organizer, created.id)).version,
  });
  const closedWeekly = await f.send<TeamMeetingDetail>(
    f.attendee,
    "POST",
    `${weeklyPath}/decisions/${decisionId(decided, desk)}/corrections`,
    { text: deskCorrection }
  );
  expect(closedWeekly.status).toBe("CLOSED");
  const deskId = decisionId(closedWeekly, desk);
  const correctionId = decisionId(closedWeekly, deskCorrection);

  const reviewDay = inDays(-3, 12);
  const second = await f.createMeeting({
    title: review,
    startsAt: reviewDay,
    organizerStaffId: f.staff.organizer,
    participantStaffIds: [f.staff.organizer, f.staff.attendee],
  });
  const secondAgenda = await f.addItem(f.organizer, second.id, { title: aisles });
  await f.send(f.organizer, "POST", `/team-meetings/${second.id}/decisions`, {
    agendaItemId: itemId(secondAgenda, aisles),
    text: repaint,
  });
  const third = await f.createMeeting({
    title: onboarding,
    startsAt: inDays(-20, 9),
    organizerStaffId: f.staff.organizer,
    participantStaffIds: [f.staff.organizer, f.staff.colleague, newcomer.staffId],
  });
  const thirdAgenda = await f.addItem(f.organizer, third.id, { title: contact });
  await f.send(newcomer.actor, "POST", `/team-meetings/${third.id}/decisions`, {
    agendaItemId: itemId(thirdAgenda, contact),
    text: named,
  });

  const organizer = await openAs(browser, f.organizer, desktop);
  const attendee = await openAs(browser, f.attendee, desktop);

  await test.step("the organizer finds decisions across meetings by text, day and participant", async () => {
    await organizer.goto("/team-meetings");
    await organizer.getByRole("link", { name: "Find a decision" }).click();
    await expect(organizer).toHaveURL(/\/team-meetings\/decisions$/);
    await expect(heading(organizer, "Find a decision")).toBeVisible();
    // Newest meeting first: the review, the weekly meeting with its correction, the check-in.
    await expect(hits(organizer)).toHaveCount(6);
    await expect(organizer.getByText("Page 1 of 1 · Entries found: 6")).toBeVisible();
    await expect(hits(organizer).first()).toContainText(repaint);
    await expect(hits(organizer).first().getByRole("link", { name: review })).toHaveAttribute(
      "href",
      `/team-meetings/${second.id}`
    );
    await expect(hits(organizer).last()).toContainText(named);
    await expect(hits(organizer).last()).toContainText("Recorded by Nora Newcomer");

    // A correction and the entry it corrects name each other.
    const original = hit(organizer, deskId);
    await expect(original.getByText("Corrected", { exact: true })).toBeVisible();
    await expect(original).toContainText("Corrected by a later entry:");
    await expect(original.getByRole("button", { name: deskCorrection })).toBeVisible();
    await expect(original).toContainText(`Agenda item: ${cover}`);
    const correction = hit(organizer, correctionId);
    await expect(correction.getByText("Correction", { exact: true })).toBeVisible();
    await expect(correction).toContainText("Corrects this entry:");
    await expect(correction).toContainText("Correction by Arne Attendee");
    await correction.getByRole("button", { name: desk }).click();
    await expect(original).toBeFocused();
    await capture(organizer, "desktop-en-decision-search");

    // Words are matched in the decision, its agenda item and the meeting title, in any case.
    const form = searchForm(organizer);
    await form.getByLabel("Search text").fill("front DESK");
    await form.getByRole("button", { name: "Search" }).click();
    await expect(hits(organizer)).toHaveCount(2);
    await expect(organizer.getByText("Entries found: 2")).toBeVisible();
    await expect(hit(organizer, deskId)).toBeVisible();
    await expect(hit(organizer, correctionId)).toBeVisible();
    await capture(organizer, "desktop-en-decision-search-text");
    await searchForm(organizer).getByRole("button", { name: "Clear filters" }).click();
    await expect(hits(organizer)).toHaveCount(6);

    // Whole days in the reader's zone; both days are included.
    const day = reviewDay.slice(0, 10);
    await form.getByLabel("Meetings from").fill(inDays(-2, 12).slice(0, 10));
    await form.getByLabel("Meetings until").fill(day);
    await form.getByRole("button", { name: "Search" }).click();
    await expect(form.getByRole("alert")).toHaveText(
      "Enter complete dates. The first day must not be after the last day."
    );
    await form.getByLabel("Meetings from").fill(day);
    await form.getByRole("button", { name: "Search" }).click();
    await expect(hits(organizer)).toHaveCount(1);
    await expect(hits(organizer)).toContainText(repaint);
    await capture(organizer, "desktop-en-decision-search-day");
    await searchForm(organizer).getByRole("button", { name: "Clear filters" }).click();

    await form.getByLabel("Participant").selectOption({ label: "Carla Colleague" });
    await form.getByRole("button", { name: "Search" }).click();
    // The weekly meeting and the check-in; Carla did not attend the review.
    await expect(hits(organizer)).toHaveCount(5);
    await expect(organizer.getByText(repaint)).toHaveCount(0);
    await capture(organizer, "desktop-en-decision-search-participant");

    await form.getByLabel("Search text").fill("forklift");
    await form.getByRole("button", { name: "Search" }).click();
    await expect(organizer.getByText("No decisions match your search")).toBeVisible();
    await expect(
      organizer.getByText("Try other words, a wider date range or another participant.")
    ).toBeVisible();
    await capture(organizer, "desktop-en-decision-search-empty");

    expect((await search(f.organizer)).total).toBe(6);
    expect((await search(f.organizer, `?participantStaffId=${f.staff.colleague}`)).total).toBe(5);
  });

  await test.step("a participant of one meeting finds only that meeting's decisions", async () => {
    const page = await openAs(browser, reader.actor, desktop);
    await page.goto("/team-meetings/decisions");
    await expect(heading(page, "Find a decision")).toBeVisible();
    await expect(hits(page)).toHaveCount(4);
    await expect(page.getByText("Entries found: 4")).toBeVisible();
    await expect(hits(page).getByRole("link", { name: weekly })).toHaveCount(4);
    for (const text of [repaint, named, review, onboarding]) {
      await expect(page.getByText(text)).toHaveCount(0);
    }
    // Words from a meeting she did not attend find nothing.
    await searchForm(page).getByLabel("Search text").fill("aisles");
    await searchForm(page).getByRole("button", { name: "Search" }).click();
    await expect(page.getByText("No decisions match your search")).toBeVisible();
    await searchForm(page).getByRole("button", { name: "Clear filters" }).click();
    await expect(hits(page)).toHaveCount(4);
    await capture(page, "desktop-en-decision-search-one-meeting");
    await page.context().close();

    const served = await search(reader.actor);
    expect(served.total).toBe(4);
    expect(new Set(served.items.map((entry) => entry.meetingId))).toEqual(new Set([created.id]));
    // Naming someone else in the filter does not widen what is found.
    expect((await search(reader.actor, `?participantStaffId=${newcomer.staffId}`)).total).toBe(0);
    expect((await search(reader.actor, "?q=aisles")).total).toBe(0);
    expect((await search(f.attendee)).total).toBe(5);
    expect((await search(newcomer.actor)).total).toBe(1);
  });

  // The next meeting of the series: a copy of the closed one, with the two unfinished items.
  const copied = await f.send<TeamMeetingDetail>(f.organizer, "POST", `${weeklyPath}/copy`, {
    startsAt: inDays(6, 8, 30),
    title: next,
  });
  const path = `/team-meetings/${copied.id}`;
  await f.updateItem(f.organizer, copied.id, itemId(copied, cover), {
    title: cover,
    ownerStaffId: f.staff.attendee,
    notes: coverNotes,
    done: false,
    expectedVersion: copied.version,
  });
  await f.updateItem(f.organizer, copied.id, itemId(copied, stock), {
    title: stock,
    ownerStaffId: null,
    notes: stockNotes,
    done: false,
    expectedVersion: (await f.getMeeting(f.organizer, copied.id)).version,
  });
  const actions = () => f.get<MeetingActionList>(f.organizer, `${path}/actions`);
  const previousOpen = region(organizer, "Open from the previous meeting");

  await test.step("the next meeting lists the previous meeting's follow-up that is still open", async () => {
    await organizer.goto(path);
    await expect(heading(organizer, next)).toBeVisible();
    await expect(previousOpen).toContainText(`Follow-up tasks of “${weekly}” (`);
    await expect(previousOpen.getByRole("link", { name: "Previous meeting" })).toHaveAttribute(
      "href",
      weeklyPath
    );
    await expect(previousOpen.getByRole("listitem")).toHaveCount(3);
    for (const title of [callCarrier, rota, labels]) {
      await expect(previousOpen.getByRole("link", { name: title })).toBeVisible();
    }
    // Nothing was copied: the next meeting has no follow-up of its own.
    expect((await actions()).items).toEqual([]);
    await capture(organizer, "desktop-en-previous-open");

    // The assignee completes one in Tasks; it leaves the list the next time it is read.
    const open = await f.get<EmployeeTask>(
      f.attendee,
      `/tasks/${taskId(weeklyTasks, callCarrier)}`
    );
    await f.send(f.attendee, "POST", `/tasks/${open.id}/complete`, { version: open.version });
    await organizer.reload();
    await expect(previousOpen.getByRole("listitem")).toHaveCount(2);
    await expect(previousOpen.getByText(callCarrier)).toHaveCount(0);
    await capture(organizer, "desktop-en-previous-open-after-completion");
    const served = await f.get<MeetingPreviousActions>(f.organizer, `${path}/previous-actions`);
    expect(served.previous?.meetingId).toBe(created.id);
    expect(served.items).toHaveLength(2);
    // Someone who cannot see the tasks in Tasks learns only how many there are.
    const hidden = await f.get<MeetingPreviousActions>(reader.actor, `${path}/previous-actions`);
    expect(hidden.items).toEqual([]);
    expect(hidden.unavailableCount).toBe(3);
  });

  await test.step("a drafted agenda is shown unconfirmed and saves nothing until an entry is added", async () => {
    const before = await f.getMeeting(f.organizer, copied.id);
    const asked = model.requests.length;
    model.replyNext(({ user }) => {
      const { records } = JSON.parse(user) as AgendaRecords;
      const source = (text: string) => records.find((record) => record.text === text)?.id ?? -1;
      return {
        items: [
          { title: draftedRota, notes: "Open since the last meeting.", source: source(rota) },
          { title: draftedLabels, notes: null, source: source(labels) },
          { title: draftedCover, notes: null, source: source(cover) },
          // Already on the agenda of this meeting.
          { title: cover, notes: null, source: source(cover) },
          // Names a record that was never sent.
          { title: inventedItem, notes: null, source: 99 },
        ],
      };
    });
    await expect(heading(organizer, "Drafts from assistance", 2)).toBeVisible();
    await button(organizer, "Draft agenda").click();
    const panel = agendaDraft(organizer);
    await expect(panel).toBeVisible();
    await expect(panel).toContainText("This is a suggestion. Add what you want to keep;");
    // The model was asked once, proposed five entries, and the API kept the three it could verify.
    expect(model.requests).toHaveLength(asked + 1);
    expect(model.replies.at(-1)).toContain(inventedItem);
    expect(model.requests.at(-1)?.user).toContain(rota);
    expect(model.requests.at(-1)?.user).not.toContain(callCarrier);
    expect(model.requests.at(-1)?.system).not.toContain(rota);
    await expect(panel.getByRole("listitem")).toHaveCount(3);
    await expect(panel.getByText("Unconfirmed", { exact: true })).toHaveCount(3);
    await expect(panel).toContainText(`From the open follow-up task: “${rota}”`);
    await expect(panel).toContainText(`From the open follow-up task: “${labels}”`);
    await expect(panel).toContainText(`From the unfinished agenda item: “${cover}”`);
    await expect(panel.getByText(inventedItem)).toHaveCount(0);
    await expect(panel.getByRole("link", { name: "Previous meeting" })).toHaveAttribute(
      "href",
      weeklyPath
    );
    expect(await f.getMeeting(f.organizer, copied.id)).toEqual(before);
    await capture(organizer, "desktop-en-draft-agenda");

    // Adding is the normal request; the organizer's entry is accepted at once.
    await button(organizer, `Add to agenda: ${draftedRota}`).click();
    await expect(panel.getByRole("listitem")).toHaveCount(2);
    await expect(button(organizer, `Mark done: ${draftedRota}`)).toBeVisible();
    await button(organizer, `Discard: ${draftedLabels}`).click();
    await expect(panel.getByRole("listitem")).toHaveCount(1);
    await expect(panel).toContainText(draftedCover);
    await capture(organizer, "desktop-en-draft-agenda-added");
    await button(organizer, "Close draft").click();
    await expect(panel).toHaveCount(0);

    const after = await f.getMeeting(f.organizer, copied.id);
    expect(after.agenda.map((item) => item.title)).toEqual([cover, stock, draftedRota]);
    expect(after.agenda[2]).toMatchObject({
      state: "ACCEPTED",
      notes: "Open since the last meeting.",
      done: false,
    });
  });

  await test.step("a participant's drafted entry becomes a suggestion", async () => {
    const asked = model.requests.length;
    model.replyNext(({ user }) => {
      const { records } = JSON.parse(user) as AgendaRecords;
      const source = records.find((record) => record.text.startsWith(stock))?.id ?? -1;
      return { items: [{ title: draftedStock, notes: null, source }] };
    });
    await attendee.goto(path);
    await expect(heading(attendee, next)).toBeVisible();
    await button(attendee, "Draft agenda").click();
    const panel = agendaDraft(attendee);
    await expect(panel.getByRole("listitem")).toHaveCount(1);
    await expect(panel).toContainText(`From the unfinished agenda item: “${stock}`);
    expect(model.requests).toHaveLength(asked + 1);
    await capture(attendee, "desktop-en-draft-agenda-participant");
    await button(attendee, `Suggest for the agenda: ${draftedStock}`).click();
    await expect(panel).toHaveCount(0);
    await expect(attendee.getByText("Suggested by Arne Attendee")).toBeVisible();
    const after = await f.getMeeting(f.organizer, copied.id);
    expect(after.agenda.at(-1)).toMatchObject({ title: draftedStock, state: "PROPOSED" });

    // Someone without access to Tasks: the task titles they cannot see are not sent for them.
    model.replyNext(() => ({ items: [] }));
    expect(
      await f.send<MeetingAgendaDraft>(reader.actor, "POST", `${path}/assist/agenda-draft`, {}, 200)
    ).toEqual({ status: "insufficient" });
    expect(model.requests).toHaveLength(asked + 2);
    expect(model.requests.at(-1)?.user).toContain(cover);
    expect(model.requests.at(-1)?.user).not.toContain(rota);
    expect(model.requests.at(-1)?.user).not.toContain(labels);
  });

  await test.step("drafted decisions and tasks quote the notes and are recorded only when confirmed", async () => {
    const before = await f.getMeeting(f.organizer, copied.id);
    const coverId = itemId(before, cover);
    const asked = model.requests.length;
    model.replyNext(({ user }) => {
      const { records } = JSON.parse(user) as NoteRecords;
      const source = (title: string) =>
        records.find((record) => record.agendaItem === title)?.id ?? -1;
      return {
        decisions: [
          { source: source(cover), quote: "Arne covers 27 to 30 December", text: draftedDecision },
          {
            source: source(stock),
            quote: "Agreed to reorder 500 labels from the current supplier",
            text: draftedReorder,
          },
          // The quote is not in the notes.
          {
            source: source(stock),
            quote: "A cheaper supplier takes over next quarter",
            text: inventedDecision,
          },
        ],
        actions: [
          {
            source: source(cover),
            quote: "The rota must reach the team by Friday",
            title: draftedTask,
          },
          { source: source(stock), quote: "Carla checks the delivery time", title: draftedCheck },
          // Names a record that was never sent.
          { source: 99, quote: "Carla checks the delivery time", title: inventedTask },
        ],
      };
    });
    await organizer.reload();
    await expect(heading(organizer, next)).toBeVisible();
    await button(organizer, "Draft decisions and tasks").click();
    const panel = minutesDraft(organizer);
    await expect(panel).toBeVisible();
    expect(model.requests).toHaveLength(asked + 1);
    expect(model.replies.at(-1)).toContain(inventedDecision);
    expect(model.replies.at(-1)).toContain(inventedTask);
    const drafted = panel.getByRole("list", { name: "Decisions", exact: true });
    const tasks = panel.getByRole("list", { name: "Follow-up tasks", exact: true });
    await expect(drafted.getByRole("listitem")).toHaveCount(2);
    await expect(tasks.getByRole("listitem")).toHaveCount(2);
    await expect(panel.getByText("Unconfirmed", { exact: true })).toHaveCount(4);
    await expect(drafted).toContainText(
      `From the notes on “${cover}”: “Arne covers 27 to 30 December”`
    );
    await expect(tasks).toContainText(
      `From the notes on “${stock}”: “Carla checks the delivery time”`
    );
    await expect(panel).toContainText("A drafted task has no assignee and no due date.");
    await expect(panel.getByText(inventedDecision)).toHaveCount(0);
    await expect(panel.getByText(inventedTask)).toHaveCount(0);
    // Nothing exists yet: no decision on the meeting, no task in Tasks.
    expect(await f.getMeeting(f.organizer, copied.id)).toEqual(before);
    expect((await actions()).items).toEqual([]);
    await capture(organizer, "desktop-en-draft-minutes");

    await button(organizer, `Record as decision: ${draftedDecision}`).click();
    await expect(drafted.getByRole("listitem")).toHaveCount(1);
    const recorded = organizer.getByRole("list", { name: `Decisions: ${cover}` });
    await expect(recorded).toContainText(draftedDecision);
    await expect(recorded).toContainText("Recorded by Olivia Organizer");

    // A drafted task only opens the normal form with its title; the person chooses the assignee.
    await panel.getByRole("button", { name: `Create task: ${draftedTask}`, exact: true }).click();
    const form = organizer.getByRole("form", { name: "Create task" });
    await expect(form.getByLabel("Task title")).toHaveValue(draftedTask);
    await expect(form.getByLabel("Belongs to")).toHaveValue(`item:${coverId}`);
    await expect(form.getByLabel("Assigned to")).toHaveValue("");
    expect((await actions()).items).toEqual([]);
    await capture(organizer, "desktop-en-draft-task-form");
    await form.getByLabel("Assigned to").selectOption({ label: "Arne Attendee" });
    await form.getByRole("button", { name: "Create task" }).click();
    await expect(notice(organizer, "The task was created in Tasks.")).toBeVisible();
    await expect(tasks.getByRole("listitem")).toHaveCount(1);
    await expect(
      region(organizer, "Follow-up tasks").getByRole("link", { name: draftedTask })
    ).toBeVisible();
    await capture(organizer, "desktop-en-draft-minutes-confirmed");

    const after = await f.getMeeting(f.organizer, copied.id);
    expect(after.decisions.map((entry) => entry.text)).toEqual([draftedDecision]);
    expect(after.decisions[0].agendaItemId).toBe(coverId);
    const created = await actions();
    expect(created.items).toHaveLength(1);
    const task = await f.get<EmployeeTask>(f.attendee, `/tasks/${taskId(created, draftedTask)}`);
    expect(task).toMatchObject({
      title: draftedTask,
      status: "OPEN",
      ownerStaffId: f.staff.attendee,
      dueAt: null,
    });
    // What was not confirmed is gone with the draft.
    await button(organizer, "Close draft").click();
    await expect(panel).toHaveCount(0);
    expect((await f.getMeeting(f.organizer, copied.id)).decisions).toHaveLength(1);
    expect((await actions()).items).toHaveLength(1);
  });

  await test.step("without a usable answer the page says so and everything stays manual", async () => {
    // No reply is queued: the stand-in refuses the key, as a provider would.
    const asked = model.requests.length;
    await button(organizer, "Draft decisions and tasks").click();
    await expect(notice(organizer, unavailable)).toBeVisible();
    await expect(minutesDraft(organizer)).toHaveCount(0);
    expect(model.requests).toHaveLength(asked + 1);
    await capture(organizer, "desktop-en-draft-unavailable");
    expect(
      await f.send<MeetingMinutesDraft>(
        f.organizer,
        "POST",
        `${path}/assist/minutes-draft`,
        {},
        200
      )
    ).toEqual({ status: "unavailable" });
    // A meeting without an earlier one has nothing to draft an agenda from.
    expect(
      await f.send<MeetingAgendaDraft>(
        f.organizer,
        "POST",
        `/team-meetings/${second.id}/assist/agenda-draft`,
        {},
        200
      )
    ).toEqual({ status: "insufficient" });
  });

  await test.step("with assistance off there are no drafts and the record is kept by hand", async () => {
    await f.setAssistance(false);
    const asked = model.requests.length;
    await organizer.reload();
    await expect(heading(organizer, next)).toBeVisible();
    await expect(heading(organizer, "Agenda", 2)).toBeVisible();
    await expect(heading(organizer, "Drafts from assistance", 2)).toHaveCount(0);
    await expect(organizer.getByRole("button", { name: /^Draft / })).toHaveCount(0);
    expect((await f.getMeeting(f.organizer, copied.id)).access.assistance).toBe(false);
    // The request is refused before anything leaves Corely.
    expect(
      await f.send<MeetingMinutesDraft>(
        f.organizer,
        "POST",
        `${path}/assist/minutes-draft`,
        {},
        200
      )
    ).toEqual({ status: "unavailable" });
    expect(model.requests).toHaveLength(asked);

    await button(organizer, `Record decision: ${stock}`).click();
    const record = organizer.getByRole("form", { name: `Record decision: ${stock}` });
    await record.getByLabel("Decision", { exact: true }).fill(manualDecision);
    await record.getByRole("button", { name: "Record decision" }).click();
    await expect(organizer.getByRole("list", { name: `Decisions: ${stock}` })).toContainText(
      manualDecision
    );
    await button(organizer, `Create task: ${manualDecision}`).click();
    const form = organizer.getByRole("form", { name: "Create task" });
    await form.getByLabel("Task title").fill(manualTask);
    await form.getByLabel("Assigned to").selectOption({ label: "Carla Colleague" });
    await form.getByRole("button", { name: "Create task" }).click();
    await expect(notice(organizer, "The task was created in Tasks.")).toBeVisible();
    await expect(
      region(organizer, "Follow-up tasks").getByRole("link", { name: manualTask })
    ).toBeVisible();
    await capture(organizer, "desktop-en-assistance-off");

    const after = await f.getMeeting(f.organizer, copied.id);
    expect(after.decisions.map((entry) => entry.text)).toEqual([draftedDecision, manualDecision]);
    expect((await actions()).items).toHaveLength(2);
  });

  const minutes = (actor: typeof f.organizer) =>
    f.get<MeetingMinutesOverview>(actor, `${path}/minutes`);
  /** The notification requests the tenant's outbox holds for this meeting. */
  const intents = async () =>
    (
      await getPrisma().outboxEvent.findMany({
        where: { tenantId: f.tenantId, eventType: "notifications.intent" },
      })
    ).filter((event) => event.payloadJson.includes(copied.id));
  let sentText = "";

  await test.step("minutes wait for the meeting to be closed", async () => {
    const section = region(organizer, "Minutes");
    await expect(section).toContainText(
      "You can send minutes to the participants once the meeting is closed."
    );
    await expect(button(organizer, "Prepare minutes")).toHaveCount(0);
    // The whole page in this state is the previous shot; this one is the section alone.
    await section.screenshot({
      path: testInfo.outputPath("desktop-en-minutes-open-hint.png"),
      animations: "disabled",
    });
    // A participant cannot send minutes, so the open meeting shows them no Minutes section.
    await attendee.reload();
    await expect(heading(attendee, next)).toBeVisible();
    await expect(heading(attendee, "Follow-up tasks", 2)).toBeVisible();
    await expect(heading(attendee, "Minutes", 2)).toHaveCount(0);
    const open = await f.getMeeting(f.organizer, copied.id);
    const refused = await f.send<{ code?: string }>(
      f.organizer,
      "POST",
      `${path}/minutes`,
      { text: "Too early", expectedVersion: open.version },
      409
    );
    expect(refused.code).toBe("TeamMeetings:MEETING_NOT_CLOSED");
  });

  await test.step("the organizer prepares, checks and sends the minutes of the closed meeting", async () => {
    await button(organizer, "Close meeting").click();
    await organizer
      .getByRole("alertdialog", { name: "Close this meeting?" })
      .getByRole("button", { name: "Close meeting" })
      .click();
    await expect(notice(organizer, "The meeting is closed.")).toBeVisible();
    const section = region(organizer, "Minutes");
    await expect(section.getByText("No minutes have been sent yet.")).toBeVisible();

    await button(organizer, "Prepare minutes").click();
    const form = organizer.getByRole("form", { name: "Prepare minutes" });
    const text = form.getByLabel("Text of the minutes");
    // Put together from the record: the agenda in order, decisions and tasks under their item.
    const composed = await text.inputValue();
    for (const line of [
      `Minutes: ${next}`,
      "Organizer: Olivia Organizer",
      "Participants: Olivia Organizer, Arne Attendee, Carla Colleague, Rita Reader, Otto Outsider",
      `1. ${cover}`,
      `- Decision: ${draftedDecision}`,
      `- Follow-up task: ${draftedTask} · Assigned to Arne Attendee · No due date · Open`,
      `2. ${stock}`,
      `- Decision: ${manualDecision}`,
      `- Follow-up task: ${manualTask} · Assigned to Carla Colleague · No due date · Open`,
      `3. ${draftedRota}`,
      "- No decision or follow-up task recorded.",
    ]) {
      expect(composed).toContain(line);
    }
    // The suggestion that was never accepted is not part of the minutes.
    expect(composed).not.toContain(draftedStock);
    sentText = `${composed}\n\n${closing}`;
    await text.fill(sentText);

    // Who is notified is decided by the server and shown before sending, with the reasons.
    const recipients = form.getByRole("list", { name: "Will be notified (2)" });
    await expect(recipients.getByRole("listitem")).toHaveText(["Arne Attendee", "Rita Reader"]);
    const notReached = form.getByRole("list", { name: "Will not be notified (2)" });
    await expect(notReached.getByRole("listitem")).toHaveText([
      "Carla Colleague — no linked account",
      "Otto Outsider — no access to meetings",
    ]);
    await expect(form).toContainText("No email is sent, you are not notified yourself");
    await capture(organizer, "desktop-en-minutes-compose");

    const before = await minutes(f.organizer);
    expect(before.sent).toEqual([]);
    expect(before.access.canSend).toBe(true);
    expect(await intents()).toEqual([]);

    await form.getByRole("button", { name: "Send minutes" }).click();
    const dialog = organizer.getByRole("alertdialog", { name: "Send these minutes?" });
    await expect(dialog).toContainText("Will be notified: Arne Attendee, Rita Reader.");
    await expect(dialog).toContainText("cannot be changed afterwards");
    await capture(organizer, "desktop-en-minutes-confirm");
    // Nothing is sent before the person confirms.
    expect((await minutes(f.organizer)).sent).toEqual([]);
    await dialog.getByRole("button", { name: "Send to 2 participants" }).click();
    await expect(organizer.getByText("The minutes were sent.")).toBeVisible();

    const sent = section.getByRole("list", { name: "Minutes" }).getByRole("listitem");
    await expect(sent).toHaveCount(1);
    await expect(sent).toContainText("Sent by Olivia Organizer on ");
    await expect(sent).toContainText("Notified (2): Arne Attendee, Rita Reader");
    await expect(sent).toContainText(closing);
    await expect(form).toHaveCount(0);
    await capture(organizer, "desktop-en-minutes-sent");
  });

  await test.step("the server notified the reachable participants and nobody else", async () => {
    const overview = await minutes(f.organizer);
    expect(overview.sent).toHaveLength(1);
    expect(overview.sent[0].text).toBe(sentText);
    // The participants with an account that may use Meetings, without the sender.
    const reachable = sorted([f.staff.attendee, reader.staffId]);
    expect(sorted(overview.sent[0].recipients.map((person) => person.staffId))).toEqual(reachable);
    expect(sorted(overview.recipients.map((person) => person.staffId))).toEqual(reachable);
    expect(
      overview.notReached.map(({ person, reason }) => [person.staffId, reason]).sort()
    ).toEqual(
      [
        [f.staff.colleague, "no-account"],
        [ottoStaffId, "no-access"],
      ].sort()
    );

    // One notification request in the outbox, addressed to exactly those accounts.
    const events = await intents();
    expect(events).toHaveLength(1);
    const payload = JSON.parse(events[0].payloadJson) as NotificationIntentPayload;
    expect(payload.type).toBe("team-meetings.minutes");
    expect(sorted(payload.recipientUserIds)).toEqual(
      sorted([f.attendee.userId, reader.actor.userId])
    );
    for (const userId of [f.organizer.userId, f.outsider.userId, f.manager.userId]) {
      expect(events[0].payloadJson).not.toContain(userId);
    }
    expect(payload.resource.url).toBe(path);
    // It says that minutes exist; the text is read on the meeting.
    for (const part of [closing, draftedDecision, manualDecision, draftedTask, "Olivia"]) {
      expect(events[0].payloadJson).not.toContain(part);
    }
  });

  await test.step("a participant reads the minutes; someone who did not attend cannot", async () => {
    await attendee.reload();
    await expect(heading(attendee, next)).toBeVisible();
    const section = region(attendee, "Minutes");
    const sent = section.getByRole("list", { name: "Minutes" }).getByRole("listitem");
    await expect(sent).toHaveCount(1);
    await expect(sent).toContainText("Sent by Olivia Organizer on ");
    await expect(sent).toContainText(`Minutes: ${next}`);
    await expect(sent).toContainText(closing);
    await expect(button(attendee, "Prepare minutes")).toHaveCount(0);
    await capture(attendee, "desktop-en-minutes-participant");
    const served = await minutes(reader.actor);
    expect(served.access.canSend).toBe(false);
    expect(served.sent[0].text).toBe(sentText);

    // Holds the Meetings permission, but is not a participant of this meeting.
    const page = await openAs(browser, newcomer.actor, desktop);
    await page.goto(path);
    await expect(page.getByRole("alert")).toContainText(
      "This meeting does not exist, or you are not one of its participants."
    );
    await expect(page.getByText(closing)).toHaveCount(0);
    await capture(page, "desktop-en-minutes-not-a-participant");
    await page.context().close();
    for (const suffix of ["", "/minutes"]) {
      const refused = await request.get(`${apiUrl}${path}${suffix}`, {
        headers: buildAuthHeaders(newcomer.actor.auth),
      });
      expect(refused.status()).toBe(404);
    }
  });

  await test.step("delivery puts the notice in the recipients' bell menu, without the text", async () => {
    if (!workerToken) {
      testInfo.annotations.push({
        type: "not run",
        description:
          "Bell menu: set TEAM_MEETINGS_WORKER_TOKEN to the API's WORKER_API_SERVICE_TOKEN to deliver the outbox",
      });
      return;
    }
    const inbox = async (actor: typeof f.organizer) =>
      (await f.get<ListNotificationsResponse>(actor, "/notifications")).items.filter(
        (entry) => entry.type === "team-meetings.minutes"
      );
    // The API delivers its outbox when the scheduler calls this endpoint; here the run does.
    await expect
      .poll(
        async () => {
          const drained = await request.post(`${apiUrl}/internal/background/outbox/drain`, {
            headers: { "x-service-token": workerToken },
            data: { limit: 100 },
          });
          expect(drained.status(), await drained.text()).toBe(201);
          return (await inbox(f.attendee)).length;
        },
        { timeout: 120_000 }
      )
      .toBe(1);
    const [received] = await inbox(f.attendee);
    expect(received).toMatchObject({
      title: "Meeting minutes are ready",
      body: next,
      readAt: null,
      resource: { url: path },
    });
    expect(JSON.stringify(received)).not.toContain(closing);
    expect(await inbox(reader.actor)).toHaveLength(1);
    // The sender, a manager and someone who did not attend get nothing.
    for (const actor of [f.organizer, f.manager, newcomer.actor]) {
      expect(await inbox(actor)).toEqual([]);
    }

    // A recipient who signs in afterwards finds the notice in the bell menu.
    const page = await openAs(browser, reader.actor, desktop);
    await page.goto("/team-meetings");
    await expect(heading(page, "Meetings")).toBeVisible();
    await expect(page.getByRole("link", { name: next, exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Notifications, 1 unread" }).click();
    const menu = page.getByRole("dialog", { name: "Notifications" });
    await expect(menu).toContainText("Meeting minutes are ready");
    await expect(menu).toContainText(next);
    await expect(menu).not.toContainText(closing);
    await page.mouse.move(0, 0);
    await page.screenshot({
      path: testInfo.outputPath("desktop-en-minutes-notification.png"),
      animations: "disabled",
    });
    // The notice leads to the meeting, where the reader is checked again.
    await menu.getByRole("link").filter({ hasText: "Meeting minutes are ready" }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(region(page, "Minutes")).toContainText(closing);
    await page.context().close();
  });

  await test.step("German and Vietnamese render the search and the minutes on a phone", async () => {
    const copy = {
      de: {
        find: "Beschluss suchen",
        decisions: "Beschlüsse",
        found: "Gefundene Einträge: 8",
        corrected: "Korrigiert",
        closed: "Abgeschlossen",
        minutes: "Protokoll",
        prepare: "Protokoll vorbereiten",
        sentBy: "Gesendet von Olivia Organizer am ",
        recipients: "Werden benachrichtigt (2)",
        notReached: "Werden nicht benachrichtigt (2)",
        noAccount: "Carla Colleague — kein verknüpftes Konto",
        heading: `Protokoll: ${next}`,
      },
      vi: {
        find: "Tìm quyết định",
        decisions: "Quyết định",
        found: "Số mục tìm thấy: 8",
        corrected: "Đã đính chính",
        closed: "Đã đóng",
        minutes: "Biên bản",
        prepare: "Soạn biên bản",
        sentBy: "Olivia Organizer gửi lúc ",
        recipients: "Sẽ được thông báo (2)",
        notReached: "Sẽ không được thông báo (2)",
        noAccount: "Carla Colleague — chưa có tài khoản liên kết",
        heading: `Biên bản: ${next}`,
      },
    };
    for (const language of ["de", "vi"] as const) {
      const t = copy[language];
      const page = await openAs(browser, f.organizer, phone, language);
      await page.goto("/team-meetings/decisions");
      await expect(heading(page, t.find)).toBeVisible();
      await expect(hits(page, t.decisions)).toHaveCount(8);
      await expect(page.getByText(t.found)).toBeVisible();
      await expect(hit(page, deskId).getByText(t.corrected, { exact: true })).toBeVisible();
      expect(await noOverflow(page)).toBe(true);
      await capture(page, `mobile-${language}-decision-search`);

      await page.goto(path);
      await expect(heading(page, next)).toBeVisible();
      await expect(page.getByText(t.closed, { exact: true })).toBeVisible();
      const section = region(page, t.minutes);
      await expect(section.getByRole("listitem").first()).toContainText(t.sentBy);
      // The text is composed in the language of whoever prepares it.
      await section.getByRole("button", { name: t.prepare }).click();
      const form = page.getByRole("form", { name: t.prepare });
      await expect(form.getByRole("textbox")).toHaveValue(new RegExp(`^${t.heading}\\n`));
      await expect(
        form.getByRole("list", { name: t.recipients }).getByRole("listitem")
      ).toHaveCount(2);
      await expect(form.getByRole("list", { name: t.notReached })).toContainText(t.noAccount);
      expect(await noOverflow(page)).toBe(true);
      await capture(page, `mobile-${language}-minutes`);
      await page.context().close();
    }
    // Opening the text sent nothing.
    expect((await minutes(f.organizer)).sent).toHaveLength(1);
    expect(await intents()).toHaveLength(1);
  });
});
