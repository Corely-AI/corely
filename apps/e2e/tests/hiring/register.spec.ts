import { expect, test } from "@playwright/test";
import { capture, hiring, register } from "./hiring-fixture";

test("a recruiter can create an opening, register a candidate and retrieve a private PDF", async ({
  page,
}, info) => {
  const data = register();
  const [opening] = data.openings.splice(0);
  const [candidate] = data.candidates.splice(0);
  const api = await hiring(page, data);
  let release = () => {};
  api.beforeRead = new Promise<void>((resolve) => {
    release = resolve;
  });
  const pdf = Buffer.from("%PDF-1.4\n% Synthetic file\n%%EOF");
  api.onCommand = (command) => {
    switch (command.type) {
      case "createOpening":
        expect(command).toMatchObject({
          title: opening.title,
          ownerId: opening.ownerId,
          managerId: opening.managerId,
        });
        data.openings.push(opening);
        return { id: opening.id };
      case "addCandidate":
        expect(command).toMatchObject({
          openingId: opening.id,
          name: candidate.name,
          email: candidate.email,
          source: candidate.source,
          notes: candidate.notes,
        });
        data.candidates.push(candidate);
        return { id: candidate.id };
      case "uploadDocument":
        expect(command).toMatchObject({
          id: candidate.id,
          version: 1,
          base64: pdf.toString("base64"),
          filename: "resume.pdf",
        });
        candidate.documents.push({ id: "file-a", filename: command.filename });
        candidate.version++;
        return { id: "file-a" };
      case "editOpening":
        expect(command).toMatchObject({ id: opening.id, version: opening.version });
        opening.status = command.status;
        opening.version++;
        return { id: opening.id };
      default:
        return 400;
    }
  };
  await page.route("**/api/hiring/candidates/candidate-a/documents/file-a", (route) => {
    expect(route.request().headers()["x-workspace-id"]).toBe("workspace-a");
    return route.fulfill({ body: pdf, contentType: "application/pdf" });
  });

  await page.goto("/hiring");
  try {
    await expect(page.getByRole("status").filter({ hasText: "Loading Hiring" })).toHaveCount(1);
    await capture(page, info, "loading");
  } finally {
    release();
  }
  await expect(page.getByText("No openings yet")).toBeVisible();
  await capture(page, info, "empty");
  await page.getByRole("link", { name: "New opening" }).click();
  await page.getByLabel("Job title").fill(opening.title);
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Owner", { exact: true })).toBeFocused();
  await page.getByLabel("Owner", { exact: true }).selectOption(opening.ownerId);
  await page.getByLabel("Hiring manager").selectOption(opening.managerId);
  await capture(page, info, "create");
  await page.getByRole("button", { name: "Create opening" }).click();
  await expect(page.getByRole("heading", { name: opening.title })).toBeVisible();
  await expect(page.getByText("No candidates yet")).toBeVisible();
  await page.getByRole("button", { name: "Add candidate" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Full name").fill(candidate.name);
  await dialog.getByLabel("Email").fill(candidate.email);
  await dialog.getByLabel("Phone").fill(candidate.phone);
  await dialog.getByLabel("Source").fill(candidate.source);
  await dialog.getByLabel("Notes").fill(candidate.notes);
  await capture(page, info, "add-candidate");
  await dialog.getByRole("button", { name: "Save candidate" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByText(candidate.name, { exact: true }).click();
  await expect(page.getByText(candidate.notes)).toBeVisible();
  await page
    .getByLabel("Upload PDF")
    .setInputFiles({ name: "resume.pdf", mimeType: "application/pdf", buffer: pdf });
  await page.getByRole("button", { name: "Upload PDF", exact: true }).click();
  await expect(page.getByText("resume.pdf")).toBeVisible();
  await capture(page, info, "candidate");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /Download/ }).click();
  expect((await download).suggestedFilename()).toBe("resume.pdf");

  for (const [status, label] of [
    ["closed", "Closed"],
    ["archived", "Archived"],
  ]) {
    await page.getByRole("link", { name: "Edit opening" }).click();
    await page.getByLabel("Status", { exact: true }).selectOption(status);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("heading", { name: opening.title })).toBeVisible();
    await expect(page.getByText(label, { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add candidate" })).toHaveCount(0);
  }
  expect(api.commands.map((c) => c.type)).toEqual([
    "createOpening",
    "addCandidate",
    "uploadDocument",
    "editOpening",
    "editOpening",
  ]);
});

test("read failures can be retried and a later denial clears candidate details", async ({
  page,
}, info) => {
  const data = register();
  const api = await hiring(page, data);
  api.status = 500;
  await page.goto("/hiring/opening-a");
  await expect(page.getByRole("alert")).toContainText("Couldn’t load Hiring.");
  await capture(page, info, "error");
  api.status = 200;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await page.getByText(data.candidates[0].name, { exact: true }).click();
  await expect(page.getByText(data.candidates[0].notes)).toBeVisible();
  api.onCommand = () => 403;
  await page.getByRole("button", { name: "Add candidate" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Full name").fill("Morgan Example");
  await dialog.getByLabel("Email").fill("morgan@example.invalid");
  await dialog.getByRole("button", { name: "Save candidate" }).click();
  await expect(page.getByRole("alert")).toContainText("You don’t have access to Hiring.");
  await expect(page.getByText(data.candidates[0].name)).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
  await capture(page, info, "denied");
});

test("German phone view lists assigned openings and hides recruiter controls", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const data = register();
  data.canManage = false;
  data.openings[0].managerId = "user-a";
  const api = await hiring(page, data, "de");
  let release = () => {};
  api.beforeRead = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.goto("/hiring");
  try {
    await expect(
      page.getByRole("status").filter({ hasText: "Personalgewinnung wird geladen" })
    ).toHaveCount(1);
    await capture(page, info, "phone-loading");
  } finally {
    release();
  }
  const link = page.getByRole("link", { name: data.openings[0].title });
  await expect(link).toBeVisible();
  await expect(page.getByRole("link", { name: "Neue Stelle" })).toHaveCount(0);
  await capture(page, info, "phone-openings");
  await link.click();
  await page.getByText(data.candidates[0].name, { exact: true }).click();
  await expect(page.getByText(data.candidates[0].notes)).toBeVisible();
  await expect(page.getByRole("button", { name: "Bewerbung hinzufügen" })).toHaveCount(0);
  await expect(page.getByLabel("PDF hochladen")).toHaveCount(0);
  await capture(page, info, "phone-manager");
});

test("Vietnamese list filters titles and recovers from an empty match", async ({ page }, info) => {
  const data = register();
  await hiring(page, data, "vi");
  await page.goto("/hiring");
  const link = page.getByRole("link", { name: data.openings[0].title });
  await expect(link).toBeVisible();
  await capture(page, info, "openings-vi");
  await page.getByLabel("Lọc theo chức danh").fill("no matching job");
  await expect(page.getByText("Không có vị trí phù hợp")).toBeVisible();
  await page.getByRole("button", { name: "Xóa bộ lọc" }).click();
  await expect(link).toBeVisible();
});
