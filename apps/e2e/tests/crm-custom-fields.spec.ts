import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
const api = process.env.API_URL ?? "http://localhost:3000";
test("edits typed fields from CRM records and lists, rejects stale saves and renders branded states", async ({
  page,
  request,
  testData,
  hostAdminData,
}, info) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(15_000);
  const login = await request.post(api + "/auth/login", {
    data: {
      email: hostAdminData.user.email,
      password: hostAdminData.user.password,
    },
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
  async function create(path: string, data: unknown) {
    const response = await request.post(api + path, { headers, data });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as { id: string; lead?: { id: string } };
  }
  const company = await create("/crm/identities", {
    kind: "ORGANIZATION",
    displayName: "Field Company",
  });
  const person = await create("/crm/identities", {
    kind: "INDIVIDUAL",
    displayName: "Field Person",
  });
  const lead = await create("/crm/leads", { companyName: "Field Lead" });
  const deal = await create("/crm/deals", { title: "Field Deal", partyId: company.id });
  const definitions: { id: string; key: string }[] = [];
  for (const [key, label, type] of [
    ["segment", "Segment", "TEXT"],
    ["count", "Count", "NUMBER"],
    ["eligible", "Eligible", "BOOLEAN"],
    ["review", "Review date", "DATE"],
    ["budget", "Budget", "MONEY"],
    ["priority", "Priority", "SELECT"],
    ["services", "Services", "MULTI_SELECT"],
  ]) {
    const def = await create("/customization/custom-fields", {
      entityType: "party",
      key,
      label,
      type,
      required: false,
      isIndexed: true,
      ...(type === "SELECT" || type === "MULTI_SELECT" ? { options: ["a", "b"] } : {}),
    });
    definitions.push({ id: def.id, key });
  }
  const leadField = await create("/customization/custom-fields", {
    entityType: "crm_lead",
    key: "qualification",
    label: "Qualification",
    type: "TEXT",
    required: false,
    isIndexed: true,
  });
  const dealField = await create("/customization/custom-fields", {
    entityType: "crm_deal",
    key: "forecast",
    label: "Forecast",
    type: "NUMBER",
    required: false,
    isIndexed: true,
  });
  type Snapshot = { version: string; values: Record<string, unknown> };
  async function read(type: string, id: string) {
    const result = await request.get(api + "/crm/custom-fields/" + type + "/" + id, { headers });
    expect(result.ok(), await result.text()).toBe(true);
    return (await result.json()) as Snapshot;
  }
  async function write(type: string, id: string, values: Record<string, unknown>) {
    const before = await read(type, id);
    const result = await request.put(api + "/crm/custom-fields/" + type + "/" + id, {
      headers,
      data: { values, expectedVersion: before.version, idempotencyKey: crypto.randomUUID() },
    });
    expect(result.ok(), await result.text()).toBe(true);
  }
  const seed = Object.fromEntries(
    definitions.map((field, index) => [
      field.id,
      [
        "Customer " + "Long".repeat(45),
        0,
        false,
        "2026-12-04",
        { amountCents: 0, currency: "EUR" },
        "a",
        ["b"],
      ][index],
    ])
  );
  await write("COMPANIES", company.id, seed);
  await write("PEOPLE", person.id, seed);
  await write("LEADS", lead.lead!.id, { [leadField.id]: "Reviewed" });
  await write("DEALS", deal.id, { [dealField.id]: 0 });
  await page.evaluate(() =>
    localStorage.setItem(
      "Corely One ERP-theme",
      JSON.stringify({ state: { theme: "light", resolvedTheme: "light" }, version: 0 })
    )
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const fieldUrl = "**/api/crm/custom-fields/COMPANIES/" + company.id;
  await page.route(fieldUrl, async (route) => {
    entered();
    await gate;
    await route.continue();
  });
  await page.goto("/crm/companies/" + company.id + "?lang=en");
  await started;
  await page.screenshot({
    path: info.outputPath("fields-loading-light-phone.png"),
    animations: "disabled",
  });
  release();
  const fields = page.locator("#custom-fields");
  await expect(fields.getByTestId("custom-field-value-count")).toHaveText("0", { timeout: 30_000 });
  await page.unroute(fieldUrl);
  await fields.getByRole("button", { name: "Edit", exact: true }).click();
  await fields.getByLabel("Segment", { exact: true }).fill("Expansion");
  await fields.getByLabel("Count", { exact: true }).fill("0");
  await fields.getByLabel("Eligible", { exact: true }).check();
  await fields.getByLabel("Review date", { exact: true }).fill("2026-12-05");
  await fields.getByLabel("Currency", { exact: true }).fill("USD");
  await page.screenshot({
    path: info.outputPath("fields-edit-light-phone.png"),
    animations: "disabled",
  });
  await fields.getByRole("button", { name: "Save", exact: true }).click();
  await expect(fields.getByTestId("custom-field-value-segment")).toHaveText("Expansion");
  expect((await read("COMPANIES", company.id)).values[definitions[4].id]).toEqual({
    amountCents: 0,
    currency: "USD",
  });
  await fields.getByRole("button", { name: "Edit", exact: true }).click();
  await fields.getByLabel("Segment", { exact: true }).fill("Stale draft");
  const current = await read("COMPANIES", company.id);
  await write("COMPANIES", company.id, {
    ...current.values,
    [definitions[0].id]: "Concurrent change",
  });
  await fields.getByRole("button", { name: "Save", exact: true }).click();
  await expect(fields.getByRole("alert")).toBeVisible();
  await expect(fields.getByLabel("Segment", { exact: true })).toHaveValue("Stale draft");
  await page.screenshot({
    path: info.outputPath("fields-stale-light-phone.png"),
    animations: "disabled",
  });
  await fields.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(fields.getByTestId("custom-field-value-segment")).toHaveText("Concurrent change");
  await page.goto("/crm/companies?lang=en");
  await page.getByRole("button", { name: "Custom fields — Field Company", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("custom-field-value-segment")).toHaveText("Concurrent change");
  await page.screenshot({
    path: info.outputPath("fields-list-dialog-light-phone.png"),
    animations: "disabled",
  });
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
      for (const lang of ["en", "de", "vi"]) {
        for (const [kind, path, key] of [
          ["person", "/crm/contacts/" + person.id, "segment"],
          ["company", "/crm/companies/" + company.id, "segment"],
          ["lead", "/crm/leads/" + lead.lead!.id, "qualification"],
          ["deal", "/crm/deals/" + deal.id, "forecast"],
        ]) {
          await page.goto(path + "?lang=" + lang);
          await expect(page.getByTestId("custom-field-value-" + key)).toBeVisible();
          await expect(page.locator("#custom-fields")).not.toContainText("common.");
          await page.locator("#custom-fields").scrollIntoViewIfNeeded();
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
            )
          ).toBe(true);
          await page.screenshot({
            path: info.outputPath(
              "fields-" + kind + "-" + theme + "-" + lang + "-" + viewport.width + ".png"
            ),
            animations: "disabled",
          });
        }
      }
    }
  }
  await page.evaluate(() =>
    localStorage.setItem(
      "Corely One ERP-theme",
      JSON.stringify({ state: { theme: "light", resolvedTheme: "light" }, version: 0 })
    )
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings/custom-attributes/custom-fields?entityType=crm_lead&lang=en");
  await expect(page.getByText("Qualification", { exact: true })).toBeVisible();
  await page.getByTestId("custom-field-new").click();
  const definitionDialog = page.getByRole("dialog");
  await definitionDialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(definitionDialog.getByRole("alert")).toHaveText("Enter a key and label for the field.");
  await page.screenshot({
    path: info.outputPath("fields-definition-error-light-phone.png"),
    animations: "disabled",
  });
  await definitionDialog.locator("#custom-definition-key").fill("follow_up");
  await definitionDialog.locator("#custom-definition-label").fill("Follow-up");
  await definitionDialog
    .getByRole("button", { name: "Save", exact: true })
    .scrollIntoViewIfNeeded();
  await page.screenshot({
    path: info.outputPath("fields-definition-dialog-light-phone.png"),
    animations: "disabled",
  });
  await definitionDialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Follow-up", { exact: true })).toBeVisible();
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
      for (const lang of ["en", "de", "vi"]) {
        await page.goto(
          "/settings/custom-attributes/custom-fields?entityType=crm_lead&lang=" + lang
        );
        await expect(page.getByText("Qualification", { exact: true })).toBeVisible();
        await expect(page.getByText("Follow-up", { exact: true })).toBeVisible();
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
          )
        ).toBe(true);
        await page.screenshot({
          path: info.outputPath(
            "fields-settings-" + theme + "-" + lang + "-" + viewport.width + ".png"
          ),
          animations: "disabled",
        });
      }
    }
  }
});
