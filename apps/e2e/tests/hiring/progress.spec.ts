import { expect, test } from "@playwright/test";
import { capture, hiring, register } from "./hiring-fixture";

const actor = { actorId: "user-a", actorName: "Alex Example", at: "2027-01-03T08:00:00Z" };

test("a recruiter records an interview, moves through the fixed stages and confirms a human outcome", async ({
  page,
}, info) => {
  const data = register();
  const candidate = data.candidates[0];
  const api = await hiring(page, data);
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") {
      writes.push(new URL(request.url()).pathname);
    }
  });
  api.onCommand = (command) => {
    if (command.type !== "move" && command.type !== "schedule" && command.type !== "decide") {
      return 400;
    }
    expect(command.id).toBe(candidate.id);
    expect(command.version).toBe(candidate.version);
    if (command.type === "move") {
      candidate.stage = command.stage;
      candidate.history.push({ ...actor, stage: command.stage });
    } else if (command.type === "schedule") {
      const { at, location, interviewerIds } = command;
      candidate.interviews.push({ id: "slot-a", at, location, interviewerIds });
    } else {
      candidate.decision = { ...actor, outcome: command.outcome };
    }
    candidate.version++;
    return { id: candidate.id };
  };
  await page.goto("/hiring/opening-a");
  await page.getByText(candidate.name, { exact: true }).click();
  await page.getByRole("button", { name: "Move to Screening" }).click();
  await page.getByRole("button", { name: "Move to Interview" }).click();
  await expect(page.getByRole("button", { name: "Move to Final review" })).toBeVisible();
  await page.getByRole("button", { name: "Schedule interview" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Date and time").fill("2040-01-17T10:30");
  await dialog.getByLabel("Location or meeting link").fill("Studio 2");
  await dialog.getByRole("button", { name: "Save interview" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Choose at least one interviewer");
  await dialog.getByRole("checkbox", { name: "Kim Nguyen" }).check();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await capture(page, info, "schedule");
  await dialog.getByRole("button", { name: "Save interview" }).click();
  await expect(page.getByText("Studio 2")).toBeVisible();
  expect(api.commands[2]).toMatchObject({
    type: "schedule",
    at: "2040-01-17T09:30:00.000Z",
    interviewerIds: ["user-b"],
  });
  await capture(page, info, "progress");
  await page.getByRole("button", { name: "Move to Final review" }).click();
  await expect(page.getByRole("button", { name: /^Move to/ })).toHaveCount(0);
  const decide = page.getByRole("button", { name: "Record decision" });
  await decide.click();
  const outcome = dialog.getByLabel("Outcome", { exact: true });
  await expect(outcome).toHaveValue("");
  await outcome.selectOption("rejected");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(api.commands.map((c) => c.type)).toEqual(["move", "move", "schedule", "move"]);
  await decide.click();
  await outcome.selectOption("hired");
  await capture(page, info, "confirm");
  await dialog.getByRole("button", { name: "Confirm decision" }).click();
  const decision = page.getByRole("listitem").filter({ hasText: "Hired" });
  await expect(decision).toContainText("Alex Example");
  await expect(decide).toHaveCount(0);
  expect(api.commands[4]).toEqual({
    type: "decide",
    id: candidate.id,
    version: 5,
    outcome: "hired",
  });
  expect(
    writes.filter((path) => path.startsWith("/api/hiring") || /message|send|invite/.test(path))
  ).toEqual(Array(5).fill("/api/hiring/commands"));
  await capture(page, info, "decision");
});

test("a stale move refreshes the current stage without repeating a decision", async ({
  page,
}, info) => {
  const data = register();
  const candidate = data.candidates[0];
  const api = await hiring(page, data);
  api.onCommand = () => {
    candidate.stage = "screening";
    candidate.history.push({
      ...actor,
      actorName: "Kim Nguyen",
      actorId: "user-b",
      stage: "screening",
    });
    candidate.version++;
    return 409;
  };
  await page.goto("/hiring/opening-a");
  await page.getByText(candidate.name, { exact: true }).click();
  // Hold the refetch until the conflict is visible. The new version replaces the stale controls.
  let release = () => {};
  api.beforeRead = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    await page.getByRole("button", { name: "Move to Screening" }).click();
    await expect(page.getByRole("alert")).toContainText("This record changed");
  } finally {
    release();
  }
  await expect(page.getByRole("button", { name: "Move to Interview" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Screening" })).toContainText(
    "Kim Nguyen"
  );
  expect(api.commands).toHaveLength(1);
  await capture(page, info, "stale");
});

test("phone interviewer can view the assigned interview without recruiter actions", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const data = register();
  data.canManage = false;
  const candidate = data.candidates[0];
  Object.assign(candidate, { stage: "interview", email: "", phone: "", notes: "", source: "" });
  candidate.interviews.push({
    id: "slot-a",
    at: "2040-01-17T09:30:00.000Z",
    location: "Studio 2",
    interviewerIds: ["user-a"],
  });
  await hiring(page, data);
  await page.goto("/hiring/opening-a");
  await page.getByText(candidate.name, { exact: true }).click();
  await expect(page.getByText("Studio 2")).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Studio 2" })).toContainText("10:30");
  await expect(
    page.getByRole("button", { name: /Move to|Record decision|Schedule interview|Upload PDF/ })
  ).toHaveCount(0);
  await capture(page, info, "phone-interviewer");
});
