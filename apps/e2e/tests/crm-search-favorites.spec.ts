import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
const api = process.env.API_URL ?? "http://localhost:3000";
test("searches authorized records, persists ordered favorites and opens current records through the command palette", async ({
  page,
  request,
  testData,
  hostAdminData,
}, info) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(30_000);
  const login = await request.post(api + "/auth/login", {
    data: { email: hostAdminData.user.email, password: hostAdminData.user.password },
  });
  expect(login.ok()).toBe(true);
  const host = (await login.json()) as { accessToken: string };
  async function enable(enabled: boolean) {
    if (!enabled) {
      const dependent = await request.patch(
        api + "/platform/tenants/" + testData.tenant.id + "/apps/classes",
        { headers: { Authorization: "Bearer " + host.accessToken }, data: { enabled: false } }
      );
      expect(dependent.ok(), await dependent.text()).toBe(true);
    }
    const response = await request.patch(
      api + "/platform/tenants/" + testData.tenant.id + "/apps/crm",
      {
        headers: { Authorization: "Bearer " + host.accessToken },
        data: { enabled },
      }
    );
    expect(response.ok(), String(response.status()) + " " + (await response.text())).toBe(true);
  }
  await enable(true);
  await page.goto("/auth/login?tenant=" + testData.tenant.id);
  await page.locator(selectors.auth.loginEmailInput).fill(testData.user.email);
  await page.locator(selectors.auth.loginPasswordInput).fill(testData.user.password);
  await page.locator(selectors.auth.loginSubmitButton).click();
  await page.waitForURL("**/dashboard");
  const headers = await page.evaluate(() => ({
    Authorization: "Bearer " + localStorage.getItem("accessToken"),
    "X-Workspace-Id": localStorage.getItem("corely-active-workspace") ?? "",
  }));
  async function create(path: string, data: unknown) {
    const response = await request.post(api + path, { headers, data });
    expect(response.ok()).toBe(true);
    return (await response.json()) as { id: string };
  }
  const buyer = await create("/crm/identities", {
    kind: "INDIVIDUAL",
    displayName: "Harbor Buyer",
    email: "buyer@example.test",
  });
  const company = await create("/crm/identities", {
    kind: "ORGANIZATION",
    displayName: "Harbor Company",
  });
  const longName = "Harbor " + "Long".repeat(45);
  await create("/crm/identities", { kind: "ORGANIZATION", displayName: longName });
  await create("/crm/leads", { companyName: "Harbor Lead" });
  const deal = await create("/crm/deals", { title: "Harbor Deal", partyId: company.id });
  const note = await create("/crm/activities", {
    type: "NOTE",
    subject: "Harbor Note",
    body: "<p>Read the <strong>Harbor briefing</strong> safely.</p><script>window.crmSearchAttack=1</script>",
    partyId: buyer.id,
  });
  const pipeline = await create("/crm/pipelines", {
    name: "Harbor pipeline",
    stages: [{ id: "new", name: "New" }],
    idempotencyKey: "pipeline",
  });
  const viewId = crypto.randomUUID();
  await create("/crm/deal-views", {
    id: viewId,
    name: "Harbor view",
    visibility: "PERSONAL",
    expectedVersion: 0,
    idempotencyKey: "view",
    state: {
      schemaVersion: 1,
      pipelineId: pipeline.id,
      filters: {},
      sortBy: "createdAt",
      sortDirection: "desc",
      columns: ["title"],
    },
  });
  await page.evaluate(() =>
    localStorage.setItem(
      "Corely One ERP-theme",
      JSON.stringify({ state: { theme: "light", resolvedTheme: "light" }, version: 0 })
    )
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(new RegExp("/api/crm/search\\?"), async (route) => {
    await gate;
    await route.continue();
  });
  await page.goto("/crm/search");
  await expect(page.getByRole("heading", { name: "Search CRM", exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole("textbox", { name: "Search records", exact: true }).fill("Harbor");
  await expect(page.getByRole("status").filter({ hasText: "Loading" })).toBeVisible();
  await page.screenshot({
    path: info.outputPath("search-loading-light-phone.png"),
    animations: "disabled",
  });
  release();
  await expect(page.getByRole("link", { name: "Harbor Buyer", exact: true })).toBeVisible();
  await page.unroute(new RegExp("/api/crm/search\\?"));
  await expect(page.getByRole("link", { name: longName, exact: true })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
    )
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath("search-results-light-phone.png"),
    animations: "disabled",
  });
  for (const title of [
    "Harbor Buyer",
    "Harbor Company",
    "Harbor Note",
    "Harbor pipeline",
    "Harbor view",
  ]) {
    await page.getByRole("button", { name: "Add " + title + " to favorites", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Remove " + title + " from favorites", exact: true })
    ).toHaveAttribute("aria-pressed", "true");
  }
  await page.locator("main").getByRole("link", { name: "Favorites", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Favorites", exact: true })).toBeVisible();
  const move = page.getByRole("button", { name: "Move Harbor Company up", exact: true });
  await move.focus();
  const reordered = page.waitForResponse(
    (response) =>
      response.url().endsWith("/crm/favorites/reorder") && response.request().method() === "POST"
  );
  await page.keyboard.press("Enter");
  expect((await reordered).status()).toBe(201);
  await expect(
    page.locator("main tbody tr").first().getByRole("link", { name: "Harbor Company", exact: true })
  ).toBeVisible();
  await page.reload();
  await expect(
    page.locator("main tbody tr").first().getByRole("link", { name: "Harbor Company", exact: true })
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("favorites-ordered-light-phone.png"),
    animations: "disabled",
  });
  await page.getByRole("link", { name: "Harbor Note", exact: true }).click();
  await page.waitForURL("**/crm/notes/" + note.id);
  await expect(page.getByRole("heading", { name: "Harbor Note", exact: true })).toBeVisible();
  await expect(page.getByText("Harbor briefing", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window, "crmSearchAttack"))).toBeUndefined();
  await page.screenshot({
    path: info.outputPath("note-safe-light-phone.png"),
    animations: "disabled",
  });
  expect(
    (
      await request.post(api + "/crm/identities/" + company.id + "/archive", { headers, data: {} })
    ).ok()
  ).toBe(true);
  await page.goto("/crm/favorites");
  await expect(page.getByText("Unavailable record", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Harbor Company", exact: true })).toHaveCount(0);
  await page
    .getByRole("button", { name: "Remove Unavailable record from favorites", exact: true })
    .click();
  await expect(page.getByText("Unavailable record", { exact: true })).toHaveCount(0);
  await page.goto("/crm/search?q=Harbor%20Buyer");
  await expect(page.getByRole("link", { name: "Harbor Buyer", exact: true })).toBeVisible();
  expect(
    (
      await request.post(api + "/crm/identities/" + buyer.id + "/archive", { headers, data: {} })
    ).ok()
  ).toBe(true);
  await page.getByRole("link", { name: "Harbor Buyer", exact: true }).click();
  await expect(
    page.getByText("This record cannot be opened. Refresh the search to check access.", {
      exact: true,
    })
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Harbor Buyer", exact: true })).toHaveCount(0);
  await page.screenshot({
    path: info.outputPath("search-stale-light-phone.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Control+k");
  let dialog = page.getByRole("dialog", { name: "Quick navigation" });
  await dialog.getByRole("combobox").fill("Harbor Deal");
  await expect(dialog.getByRole("option", { name: /Harbor Deal/ })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.waitForURL("**/crm/deals/" + deal.id);
  await expect(page.getByRole("heading", { name: "Harbor Deal", exact: true })).toBeVisible();
  await page.keyboard.press("Control+k");
  dialog = page.getByRole("dialog", { name: "Quick navigation" });
  await dialog.getByRole("combobox").fill("Harbor Note");
  await expect(dialog.getByRole("option", { name: /Harbor Note/ })).toBeVisible();
  await enable(false);
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("alert")).toBeVisible();
  await page.screenshot({
    path: info.outputPath("palette-revoked-light-phone.png"),
    animations: "disabled",
  });
  await enable(true);
  await dialog.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(dialog.getByRole("option", { name: /Harbor Note/ })).toBeVisible();
  await page.keyboard.press("Escape");
  for (const theme of ["light", "dark"]) {
    await page.evaluate(
      (theme) =>
        localStorage.setItem(
          "Corely One ERP-theme",
          JSON.stringify({ state: { theme, resolvedTheme: theme }, version: 0 })
        ),
      theme
    );
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(viewport);
      for (const lang of ["en", "de", "vi"] as const) {
        const labels = {
          en: { search: "Search CRM", favorites: "Favorites", palette: "Quick navigation" },
          de: { search: "CRM durchsuchen", favorites: "Favoriten", palette: "Schnellnavigation" },
          vi: { search: "Tìm kiếm CRM", favorites: "Yêu thích", palette: "Điều hướng nhanh" },
        }[lang];
        await page.goto("/crm/search?q=Harbor&lang=" + lang);
        await expect(page.getByRole("heading", { name: labels.search, exact: true })).toBeVisible({
          timeout: 20_000,
        });
        await expect(page.getByRole("link", { name: longName, exact: true })).toBeVisible();
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
          )
        ).toBe(true);
        await page.screenshot({
          path: info.outputPath("search-" + theme + "-" + lang + "-" + viewport.width + ".png"),
          animations: "disabled",
        });
        await page.goto("/crm/favorites?lang=" + lang);
        await expect(
          page.getByRole("heading", { name: labels.favorites, exact: true })
        ).toBeVisible();
        await expect(page.getByRole("link", { name: "Harbor Note", exact: true })).toBeVisible();
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
          )
        ).toBe(true);
        await page.screenshot({
          path: info.outputPath("favorites-" + theme + "-" + lang + "-" + viewport.width + ".png"),
          animations: "disabled",
        });
        await page.goto("/crm/notes/" + note.id + "?lang=" + lang);
        await expect(page.getByRole("heading", { name: "Harbor Note", exact: true })).toBeVisible();
        await expect(page.getByText("Harbor briefing", { exact: true })).toBeVisible();
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
          )
        ).toBe(true);
        await page.screenshot({
          path: info.outputPath("note-" + theme + "-" + lang + "-" + viewport.width + ".png"),
          animations: "disabled",
        });
        await page.keyboard.press("Control+k");
        const palette = page.getByRole("dialog", { name: labels.palette });
        await palette.getByRole("combobox").fill("Harbor Lead");
        await expect(palette.getByRole("option", { name: /Harbor Lead/ })).toBeVisible();
        expect(
          await palette.evaluate((element) => element.scrollWidth <= element.clientWidth)
        ).toBe(true);
        await page.screenshot({
          path: info.outputPath("palette-" + theme + "-" + lang + "-" + viewport.width + ".png"),
          animations: "disabled",
        });
        await page.keyboard.press("Escape");
      }
    }
  }
});
