import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
const api = process.env.API_URL ?? "http://localhost:3000";

test("keeps CRM directories, forms and merge review within the brand in both themes and viewports", async ({
  page,
  request,
  testData,
  hostAdminData,
}, info) => {
  test.setTimeout(180000);
  const login = await request.post(api + "/auth/login", {
    data: { email: hostAdminData.user.email, password: hostAdminData.user.password },
  });
  expect(login.ok()).toBe(true);
  const host = (await login.json()) as { accessToken: string };
  expect(
    (
      await request.patch(api + "/platform/tenants/" + testData.tenant.id + "/apps/crm", {
        headers: { Authorization: "Bearer " + host.accessToken },
        data: { enabled: true },
      })
    ).ok()
  ).toBe(true);
  await page.goto("/auth/login?tenant=" + testData.tenant.id);
  await page.locator(selectors.auth.loginEmailInput).fill(testData.user.email);
  await page.locator(selectors.auth.loginPasswordInput).fill(testData.user.password);
  await page.locator(selectors.auth.loginSubmitButton).click();
  await page.waitForURL("**/dashboard");
  const headers = await page.evaluate(() => ({
    Authorization: "Bearer " + localStorage.getItem("accessToken"),
    "X-Workspace-Id": localStorage.getItem("corely-active-workspace") ?? "",
  }));
  const ids: string[] = [];
  for (const displayName of ["Harbor Buyer", "Harbor Contact"]) {
    const response = await request.post(api + "/crm/identities", {
      headers,
      data: { displayName, email: "brand@example.test" },
    });
    expect(response.ok()).toBe(true);
    ids.push(((await response.json()) as { id: string }).id);
  }
  const empty = await request.post(api + "/crm/identities", {
    headers,
    data: { displayName: "Unlisted Contact" },
  });
  expect(empty.ok()).toBe(true);
  const emptyId = ((await empty.json()) as { id: string }).id;
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    /\/api\/crm\/identities\?/,
    async (route) => {
      await gate;
      await route.continue();
    },
    { times: 1 }
  );
  await page.goto("/crm/contacts");
  try {
    await expect(page.getByRole("status").filter({ hasText: "Loading" })).toBeVisible();
    const row = page.locator("main tbody tr[aria-hidden=true]").first();
    await expect(row.locator("td:visible")).toHaveCount(2);
    expect(
      await row
        .locator("td")
        .first()
        .evaluate((element) => getComputedStyle(element.firstElementChild!).animationName)
    ).toBe("none");
    await page.screenshot({ path: info.outputPath("people-loading-390.png") });
  } finally {
    release();
  }
  await expect(page.getByRole("link", { name: "Harbor Buyer", exact: true })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Loading" })).toHaveCount(0);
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
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      for (const [name, path] of [
        ["people", "/crm/contacts"],
        ["person", "/crm/contacts/" + ids[0]],
        ["companies-empty", "/crm/companies"],
        ["new-person", "/crm/contacts/new"],
      ]) {
        await page.goto(path);
        await expect(page.locator("main h1").first()).toBeVisible();
        await expect(page.getByRole("status").filter({ hasText: "Loading" })).toHaveCount(0);
        await page.evaluate(() => document.fonts.ready);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
          )
        ).toBe(true);
        expect(
          await page.locator("main").evaluate((element) => getComputedStyle(element).fontFamily)
        ).toContain("Inter");
        // Compare an implicit border with an explicit token without relying on fixed RGB values.
        const colors = await page.locator("main").evaluate((element) => {
          const implicit = document.createElement("div"),
            explicit = document.createElement("div");
          implicit.className = "border";
          explicit.className = "border border-border";
          element.append(implicit, explicit);
          const colors = [
            getComputedStyle(implicit).borderTopColor,
            getComputedStyle(explicit).borderTopColor,
          ];
          implicit.remove();
          explicit.remove();
          return colors;
        });
        expect(colors[0]).toBe(colors[1]);
        await expect(page.locator("main select:visible")).toHaveCount(0);
        if (name === "person" || name === "new-person") {
          const expectedInset = viewport.width >= 1024 ? 32 : 16;
          const header = page
            .locator("main header")
            .filter({ has: page.getByRole("heading", { level: 1 }) });
          const [mainBox, headerBox] = await Promise.all([
            page.getByRole("main").boundingBox(),
            header.boundingBox(),
          ]);
          expect(mainBox).not.toBeNull();
          expect(headerBox).not.toBeNull();
          expect(headerBox!.x - mainBox!.x).toBeCloseTo(expectedInset, 0);
          const rightInset = mainBox!.x + mainBox!.width - headerBox!.x - headerBox!.width;
          expect(rightInset).toBeGreaterThanOrEqual(expectedInset);
          expect(rightInset).toBeLessThanOrEqual(expectedInset + 20); // Allow a vertical scrollbar.
          await expect(header.getByRole("link").first()).toBeInViewport({ ratio: 1 });
        }
        if (name === "people")
          await expect(page.getByRole("table", { name: "People", exact: true })).toBeVisible();
        if (name === "companies-empty")
          await expect(
            page.getByRole("heading", { name: "No records found", exact: true })
          ).toBeVisible();
        const capture = info.outputPath(name + "-" + theme + "-" + viewport.width + ".png");
        await page.screenshot({ path: capture, fullPage: true });
        await info.attach(name + "-" + theme + "-" + viewport.width, {
          path: capture,
          contentType: "image/png",
        });
      }
      await page.goto("/crm/contacts/" + emptyId);
      await expect(
        page.getByRole("heading", { name: "Unlisted Contact", exact: true })
      ).toBeVisible();
      await expect(page.locator("main dl")).toHaveCount(0);
      await page.goto("/crm/contacts/" + ids[0]);
      const trigger = page.getByRole("button", { name: "Review duplicates", exact: true });
      await trigger.click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "Harbor Contact", exact: true }).click();
      const field = dialog.getByRole("combobox", { name: "Name", exact: true });
      await expect(field).toBeVisible();
      await field.focus();
      await page.keyboard.press("Space");
      await expect(page.getByRole("listbox")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(field).toBeFocused();
      const box = await dialog.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
      const capture = info.outputPath("merge-" + theme + "-" + viewport.width + ".png");
      await page.screenshot({ path: capture });
      await info.attach("merge-" + theme + "-" + viewport.width, {
        path: capture,
        contentType: "image/png",
      });
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toBeFocused();
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [lang, openLabel] of [
    ["de", "Öffnen"],
    ["vi", "Mở"],
  ]) {
    await page.goto("/crm/contacts?lang=" + lang);
    await expect(page.getByRole("table")).toBeVisible();
    await expect(page.getByRole("link", { name: openLabel, exact: true })).toHaveCount(3);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
      )
    ).toBe(true);
    // The full locale assertions stay in the import flow; retain these captures for the directory.
    const capture = info.outputPath("people-" + lang + "-390.png");
    await page.screenshot({ path: capture, fullPage: true });
    await info.attach("people-" + lang, { path: capture, contentType: "image/png" });
  }
});
