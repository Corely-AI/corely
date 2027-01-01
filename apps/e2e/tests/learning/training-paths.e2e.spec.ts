import { expect, test, type Page } from "@playwright/test";
import { openAs } from "../assets/assets-fixture.ts";
import { closePrisma } from "../directory/helpers/db.ts";
import { learningFixture } from "./learning-fixture.ts";

const phone = { width: 390, height: 844 };
const desktop = { width: 1366, height: 850 };

const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test.afterAll(closePrisma);

test("a training owner builds, publishes and archives a path; readers see only what they may", async ({
  browser,
  request,
}, testInfo) => {
  const f = await learningFixture(request);
  const till = await f.procedure("Open the till");
  await f.procedure("Count the float");
  await f.procedure("Draft rota", false);
  const capture = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });

  const owner = await openAs(browser, f.owner, desktop);

  await test.step("an empty workspace explains the first step", async () => {
    await owner.goto("/learning/paths");
    await expect(owner.getByText("No training paths found")).toBeVisible();
    await expect(owner.getByText(/Create the first path/)).toBeVisible();
    await capture(owner, "desktop-en-empty");
  });

  await test.step("only published procedures are offered, and an incomplete form is refused", async () => {
    await owner.getByRole("link", { name: "New training path" }).click();
    await expect(owner.getByRole("button", { name: "Add: Open the till" })).toBeVisible();
    await expect(owner.getByRole("button", { name: "Add: Count the float" })).toBeVisible();
    await expect(owner.getByRole("button", { name: "Add: Draft rota" })).toHaveCount(0);
    await owner.getByLabel("Link title").fill("Fire safety video");
    await owner.getByLabel("Web address").fill("example.com/fire-safety");
    await owner.getByRole("button", { name: "Add an approved link" }).click();
    await expect(owner.getByRole("alert")).toContainText("complete web address");
    await owner.getByLabel("Web address").fill("https://example.com/fire-safety");
    await owner.getByRole("button", { name: "Add an approved link" }).click();
    await owner.getByRole("button", { name: "Create draft" }).click();
    await expect(owner.getByRole("alert")).toContainText("Enter a name.");
    await capture(owner, "desktop-en-create-invalid");
  });

  await test.step("the draft is created with ordered steps", async () => {
    await owner.getByLabel("Name", { exact: true }).fill("Opening the shop");
    await owner
      .getByLabel("Description (optional)")
      .fill("What new staff need before their first shift.");
    await owner.getByRole("button", { name: "Add: Open the till" }).click();
    await owner.getByRole("button", { name: "Add: Count the float" }).click();
    await owner.getByRole("button", { name: "Move up: Open the till" }).click();
    await capture(owner, "desktop-en-create");
    await owner.getByRole("button", { name: "Create draft" }).click();
    await expect(owner.getByRole("heading", { level: 1, name: "Opening the shop" })).toBeVisible();
    await expect(owner.getByText("Draft", { exact: true })).toBeVisible();
    const steps = owner.getByRole("main").getByRole("listitem");
    await expect(steps).toHaveCount(3);
    await expect(steps.nth(0)).toContainText("Open the till");
    await expect(steps.nth(1)).toContainText("Fire safety video");
    await expect(steps.nth(2)).toContainText("Count the float");
    await capture(owner, "desktop-en-detail-draft");
  });

  const detailUrl = owner.url();

  await test.step("a draft stays hidden from readers until it is published", async () => {
    const reader = await openAs(browser, f.reader, phone);
    await reader.goto("/learning/paths");
    await expect(reader.getByText("Published training paths will appear here.")).toBeVisible();
    await reader.goto(detailUrl);
    await expect(reader.getByRole("alert")).toContainText("does not exist or is not available");
    await reader.context().close();
  });

  await test.step("publishing asks for confirmation", async () => {
    await owner.getByRole("button", { name: "Publish" }).click();
    await expect(owner.getByRole("alertdialog")).toContainText("Publishing approves this path");
    await capture(owner, "desktop-en-publish-confirm");
    await owner.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
    await expect(owner.getByRole("status")).toHaveText("Saved.");
    await expect(owner.getByText("Published", { exact: true })).toBeVisible();
    await expect(owner.getByRole("button", { name: "Publish" })).toHaveCount(0);
  });

  await test.step("the list shows the path and filters by status", async () => {
    await f.path({ name: "Closing checklist", steps: [{ kind: "procedure", procedureId: till }] });
    await owner.goto("/learning/paths");
    await expect(owner.getByRole("link", { name: "Opening the shop" })).toBeVisible();
    await expect(owner.getByRole("link", { name: "Closing checklist" })).toBeVisible();
    await capture(owner, "desktop-en-list");
    await owner.getByLabel("Show").selectOption("draft");
    await expect(owner.getByRole("link", { name: "Closing checklist" })).toBeVisible();
    await expect(owner.getByRole("link", { name: "Opening the shop" })).toHaveCount(0);
    await owner.getByRole("searchbox", { name: "Search" }).fill("nothing like this");
    await owner.getByRole("search").getByRole("button", { name: "Search" }).click();
    await expect(owner.getByText("Try another search or filter.")).toBeVisible();
  });

  await test.step("a reader sees the published path read-only and can open its procedure", async () => {
    const reader = await openAs(browser, f.reader, phone);
    await reader.goto("/learning/paths");
    await expect(reader.getByRole("link", { name: "Opening the shop" })).toBeVisible();
    await expect(reader.getByRole("link", { name: "Closing checklist" })).toHaveCount(0);
    await expect(reader.getByRole("link", { name: "New training path" })).toHaveCount(0);
    await expect(reader.getByLabel("Show")).toHaveCount(0);
    expect(await noOverflow(reader)).toBe(true);
    await capture(reader, "mobile-en-list-read-only");
    await reader.goto(detailUrl);
    await expect(reader.getByRole("heading", { level: 1, name: "Opening the shop" })).toBeVisible();
    for (const name of ["Publish", "Archive"]) {
      await expect(reader.getByRole("button", { name })).toHaveCount(0);
    }
    await expect(reader.getByRole("link", { name: "Edit" })).toHaveCount(0);
    expect(await noOverflow(reader)).toBe(true);
    await capture(reader, "mobile-en-detail-read-only");
    await reader.goto(`${detailUrl}/edit`);
    await expect(reader.getByRole("alert")).toContainText("do not have access");
    await reader.goto(detailUrl);
    await reader.getByRole("link", { name: "Open the till" }).click();
    await expect(reader).toHaveURL(new RegExp(`/knowledge/published/${till}$`));
    await expect(reader.getByText("follow the posted steps")).toBeVisible();
    await reader.context().close();
  });

  await test.step("a reader without Knowledge access sees no procedure titles", async () => {
    const newcomer = await openAs(browser, f.readerWithoutKnowledge, phone);
    await newcomer.goto(detailUrl);
    await expect(
      newcomer.getByRole("heading", { level: 1, name: "Opening the shop" })
    ).toBeVisible();
    await expect(newcomer.getByText("Unavailable step")).toHaveCount(2);
    await expect(newcomer.getByText("Open the till")).toHaveCount(0);
    await expect(newcomer.getByText("Count the float")).toHaveCount(0);
    await expect(newcomer.getByRole("link", { name: /Fire safety video/ })).toBeVisible();
    expect(await noOverflow(newcomer)).toBe(true);
    await capture(newcomer, "mobile-en-detail-unavailable-steps");
    await newcomer.context().close();
  });

  await test.step("a member without the Learning permission is refused", async () => {
    const bystander = await openAs(browser, f.bystander, phone);
    await bystander.goto("/learning/paths");
    await expect(bystander.getByRole("alert")).toContainText("do not have access");
    await expect(bystander.getByRole("table")).toHaveCount(0);
    await capture(bystander, "mobile-en-denied");
    await bystander.goto(detailUrl);
    await expect(bystander.getByRole("alert")).toContainText("do not have access");
    await expect(bystander.getByText("Opening the shop")).toHaveCount(0);
    await bystander.context().close();
  });

  await test.step("the owner renames a link, and a withdrawn procedure shows as unavailable", async () => {
    await owner.goto(`${detailUrl}/edit`);
    await owner.getByRole("textbox", { name: "Link title" }).first().fill("Fire safety film");
    await owner.getByRole("button", { name: "Remove: Count the float" }).click();
    await capture(owner, "desktop-en-edit");
    await owner.getByRole("button", { name: "Save changes" }).click();
    await expect(owner.getByRole("heading", { level: 1, name: "Opening the shop" })).toBeVisible();
    await expect(owner.getByRole("link", { name: /Fire safety film/ })).toBeVisible();
    await expect(owner.getByRole("main").getByRole("listitem")).toHaveCount(2);
    await f.archiveProcedure(till);
    await owner.reload();
    await expect(owner.getByText("Unavailable step")).toHaveCount(1);
    await expect(owner.getByText("Open the till")).toHaveCount(0);
    await capture(owner, "desktop-en-detail-withdrawn-procedure");
  });

  await test.step("German and Vietnamese render on a phone without horizontal overflow", async () => {
    for (const language of ["de", "vi"]) {
      const page = await openAs(browser, f.owner, phone, language);
      await page.goto(detailUrl);
      await expect(page.getByRole("heading", { level: 1, name: "Opening the shop" })).toBeVisible();
      expect(await noOverflow(page)).toBe(true);
      await capture(page, `mobile-${language}-detail`);
      await page.goto("/learning/paths/new");
      await expect(page.getByRole("group").first()).toBeVisible();
      expect(await noOverflow(page)).toBe(true);
      await capture(page, `mobile-${language}-create`);
      await page.context().close();
    }
  });

  await test.step("an archived path is kept but can no longer be changed", async () => {
    await owner.getByRole("button", { name: "Archive" }).click();
    await expect(owner.getByRole("alertdialog")).toContainText("cannot be undone");
    await owner.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
    await expect(owner.getByText("Archived", { exact: true })).toBeVisible();
    await expect(owner.getByRole("link", { name: "Edit" })).toHaveCount(0);
    await capture(owner, "desktop-en-archived");
    await owner.goto("/learning/paths");
    await expect(owner.getByRole("link", { name: "Closing checklist" })).toBeVisible();
    await expect(owner.getByRole("link", { name: "Opening the shop" })).toHaveCount(0);
    await owner.getByLabel("Show").selectOption("archived");
    await expect(owner.getByRole("link", { name: "Opening the shop" })).toBeVisible();
  });
});
