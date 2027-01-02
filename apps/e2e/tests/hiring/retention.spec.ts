import { expect, test } from "@playwright/test";
import { capture, hiring, register } from "./hiring-fixture";

test("a confirmed handoff creates only one staff reference and erasure is explicit", async ({
  page,
}, info) => {
  const data = register();
  const candidate = data.candidates[0];
  data.canHandoff = true;
  data.openings[0].status = "closed";
  candidate.decision = {
    outcome: "hired",
    actorId: "user-a",
    actorName: "Alex Example",
    at: "2027-01-03T08:00:00Z",
  };
  candidate.retentionAt = "2027-02-02T08:00:00Z";
  const api = await hiring(page, data);
  api.onCommand = (command) => {
    if (command.type === "handoff") {
      candidate.staffId = "staff-a";
      candidate.version++;
    } else if (command.type === "erase") {
      data.candidates = [];
    } else {
      return 400;
    }
    return { id: candidate.id };
  };
  await page.goto("/hiring/opening-a");
  await page.getByText(candidate.name, { exact: true }).click();
  await expect(page.getByText(/Scheduled deletion/)).toBeVisible();
  const create = page.getByRole("button", { name: "Create staff profile" });
  await create.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Display name")).toHaveValue(candidate.name);
  await expect(dialog.getByLabel("Job title")).toHaveValue(data.openings[0].title);
  await capture(page, info, "handoff");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(api.commands).toHaveLength(0);
  await create.click();
  await dialog.getByLabel("Job title").fill("Senior coordinator");
  await dialog.getByRole("button", { name: "Confirm creation" }).click();
  const staff = page.getByRole("link", { name: "View staff profile" });
  await expect(staff).toHaveAttribute("href", /staff-a/);
  await expect(create).toHaveCount(0);
  expect(api.commands).toEqual([
    {
      type: "handoff",
      id: candidate.id,
      version: 1,
      confirmed: true,
      displayName: candidate.name,
      jobTitle: "Senior coordinator",
    },
  ]);
  await capture(page, info, "staff-reference");
  const erase = page.getByRole("button", { name: "Delete candidate data" });
  await erase.click();
  await expect(page.getByRole("button", { name: "Delete permanently" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(staff).toBeVisible();
  expect(api.commands).toHaveLength(1);
  await erase.click();
  await capture(page, info, "erase-confirmation");
  await page.getByRole("button", { name: "Delete permanently" }).click();
  await expect(page.getByText("No candidates yet")).toBeVisible();
  await expect(page.getByText(candidate.name)).toHaveCount(0);
  expect(api.commands[1]).toEqual({ type: "erase", id: candidate.id, version: 2, confirmed: true });
  await capture(page, info, "erased");
});

test("phone recruiter can change retention for future decisions", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const data = register();
  const api = await hiring(page, data);
  api.onCommand = (command) => {
    if (command.type !== "setRetention") {
      return 400;
    }
    data.retentionDays = command.days;
    return { id: "workspace-a" };
  };
  await page.goto("/hiring");
  const settings = page.getByRole("button", { name: "Retention settings" });
  await settings.click();
  const days = page.getByLabel("Retention days");
  await expect(days).toHaveValue("30");
  await days.fill("14");
  await capture(page, info, "phone-retention");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(days).toHaveCount(0);
  expect(api.commands).toEqual([{ type: "setRetention", days: 14 }]);
  await settings.click();
  await expect(days).toHaveValue("14");
});
