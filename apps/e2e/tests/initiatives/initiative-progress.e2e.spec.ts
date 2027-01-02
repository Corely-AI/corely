import { expect, test, type Page } from "@playwright/test";
import type { InitiativeProgressDraft, InitiativeTasks, InitiativeView } from "@corely/contracts";
import { closePrisma } from "../directory/helpers/db.ts";
import { initiativesFixture, openAs } from "./initiatives-fixture.ts";

const phone = { width: 390, height: 844 };
const desktop = { width: 1366, height: 1100 };

const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const card = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name }) });

test.afterAll(closePrisma);

test("progress counts follow Tasks and a drafted summary is only copied", async ({
  browser,
  request,
}, testInfo) => {
  const f = await initiativesFixture(request);
  const { id } = await f.create({
    name: "Move the studio",
    ownerStaffId: f.ownerStaffId,
    memberStaffIds: [f.memberStaffId],
    status: "ACTIVE",
  });
  const path = `/initiatives/${id}/milestones`;
  await f.post(path, { version: 1, name: "Sign lease", targetDate: "2026-12-01" });
  const view = await f.post<InitiativeView>(path, { version: 2, name: "Open doors" });
  const [lease, doors] = view.milestones;
  const addTask = (title: string, ownerStaffId: string, dueAt: string | null) =>
    f.post<InitiativeTasks>(`${path}/${lease.id}/tasks`, { title, ownerStaffId, dueAt });
  await addTask("Call the landlord", f.memberStaffId, "2026-12-02T09:00:00.000Z");
  await addTask("Book the movers", f.memberStaffId, null);
  const work = await addTask("Compare prices", f.ownerStaffId, "2026-12-03T09:00:00.000Z");
  const late = work.items.find(({ title }) => title === "Call the landlord");
  if (!late) {
    throw new Error("The created task is missing");
  }

  // Tests have no model. The draft route is answered with facts of the records above.
  const draft: InitiativeProgressDraft = {
    status: "drafted",
    checkedAt: new Date().toISOString(),
    timezone: work.timezone,
    milestones: 2,
    reached: 0,
    tasks: { open: 2, completed: 0, overdue: 1 },
    hidden: 1,
    entries: [
      {
        kind: "milestone",
        ...lease,
        late: true,
        tasks: { open: 2, completed: 0, overdue: 1 },
      },
      {
        kind: "task",
        id: late.id,
        milestoneId: lease.id,
        title: late.title,
        status: late.status,
        dueAt: late.dueAt,
        overdue: late.overdue,
      },
      { kind: "milestone", ...doors, late: false, tasks: { open: 0, completed: 0, overdue: 0 } },
    ],
  };
  const open = async (who: typeof f.manager, viewport: typeof phone, language?: string) => {
    const page = await openAs(browser, who, viewport, language);
    await page.route(`**/copilot/initiatives/${id}/progress-draft`, (route) =>
      route.fulfill({ json: draft })
    );
    await page.goto(`/initiatives/${id}`);
    return page;
  };
  const capture = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });

  await test.step("the manager sees counts of all tasks", async () => {
    const manager = await open(f.manager, desktop);
    const text = card(manager, "Sign lease");
    await expect(text.getByText("Open: 3 · Overdue: 2 · Completed: 0")).toBeVisible();
    await expect(manager.getByText("Milestones reached: 0 of 2")).toBeVisible();
    await capture(manager, "desktop-en-progress");
    await manager.context().close();
  });

  await test.step("phone views have no horizontal overflow", async () => {
    for (const [language, button] of [
      ["en", "Draft a summary"],
      ["de", "Zusammenfassung entwerfen"],
      ["vi", "Soạn bản tóm tắt"],
    ]) {
      const page = await open(f.member, phone, language);
      await page.getByRole("button", { name: button }).click();
      const source = page.getByRole("link", { name: "Open doors" });
      await expect(source).toBeVisible();
      await source.scrollIntoViewIfNeeded();
      expect(await noOverflow(page)).toBe(true);
      await capture(page, `mobile-${language}-draft`);
      await page.context().close();
    }
  });

  await test.step("the member sees their own counts, one hidden task and a draft", async () => {
    const member = await open(f.member, desktop);
    const text = card(member, "Sign lease");
    await expect(text.getByText("Open: 2 · Overdue: 1 · Completed: 0")).toBeVisible();
    await expect(text.getByText(/^1 linked task is hidden/)).toBeVisible();
    await expect(member.getByText("Compare prices")).toHaveCount(0);
    await member.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    const summary = member.getByRole("region", { name: "Progress summary" });
    await summary.getByRole("button", { name: "Draft a summary" }).click();
    await expect(summary.getByRole("link", { name: "Call the landlord" })).toBeVisible();
    await summary.getByRole("button", { name: "Copy text" }).click();
    await expect(summary.getByText("Copied.")).toBeVisible();
    const copied = await member.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain("Milestone “Sign lease”: Target date passed");
    expect(copied).toContain("no access to them: 1");
    await summary.scrollIntoViewIfNeeded();
    await capture(member, "desktop-en-draft-member");

    // The counts follow a completion in Daily Work. The initiative itself did not change.
    await summary.getByRole("link", { name: "Call the landlord" }).click();
    await member.getByRole("button", { name: "Complete", exact: true }).first().click();
    await expect(member.getByRole("button", { name: "Reopen" }).first()).toBeVisible();
    await member.goto(`/initiatives/${id}`);
    await expect(
      card(member, "Sign lease").getByText("Open: 1 · Overdue: 0 · Completed: 1")
    ).toBeVisible();
    await expect(member.getByText("Version 3")).toBeVisible();
    await member.context().close();
  });
});
