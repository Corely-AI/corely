import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

// The standalone Studio entry point requires a build with VITE_OPENBUK_APP_URL
// equal to the local test origin. All API traffic is intercepted.
test.skip(process.env.OPENBUK_STANDALONE !== "1", "Requires the standalone OpenBuk host");

for (const [locale, width, cover, confirm, back] of [
  ["en", 1440, "Find cover", "Confirm cover", "Back"],
  ["de", 390, "Vertretung suchen", "Vertretung bestätigen", "Zurück"],
  ["vi", 390, "Tìm người thay", "Xác nhận đổi người", "Quay lại"],
] as const) {
  test("review same-time cover in " + locale, async ({ page, baseURL }, testInfo) => {
    if (!baseURL || !["127.0.0.1", "localhost"].includes(new URL(baseURL).hostname))
      throw new Error("Local Studio required");
    await page.setViewportSize({ width, height: width === 390 ? 844 : 960 });
    await page.addInitScript(() => localStorage.setItem("openbuk:access", "synthetic-session"));
    const workspace = {
      id: randomUUID(),
      name: "Linden Studio",
      publicEnabled: true,
      publicModules: { booking: true },
    };
    const timezone = "Europe/Berlin";
    const staffId = randomUUID();
    const serviceId = randomUUID();
    const staffName = "Mara";
    const service = {
      serviceId,
      serviceName: "Manicure",
      durationMinutes: 45,
      priceCents: 3500,
      currency: "EUR",
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 0,
    };
    const target = { staffId: randomUUID(), staffName: "Sofia", timezone };
    const staff = [{ staffId, staffName, timezone }, target];
    const day = "2032-03-15";
    const visits = ["Alex", "Sam", "Jo"].map((customerName, i) => ({
      ...service,
      id: randomUUID(),
      reference: "TEST-" + i,
      customerName,
      staffId,
      staffName,
      timezone,
      status: "CONFIRMED",
      version: "2032-03-12T12:00:00.000Z",
      startAt: day + "T" + (10 + i) + ":00:00.000Z",
      endAt: day + "T" + (10 + i) + ":45:00.000Z",
      absenceVersion: i < 2 ? "a".repeat(64) : undefined,
    }));
    const first = visits[0];
    const preview = {
      bookingId: first.id,
      reference: first.reference,
      version: first.version,
      timezone,
      absenceVersion: first.absenceVersion,
      current: {
        startAt: first.startAt,
        endAt: first.endAt,
        resourceName: staffName,
        resourceId: staffId,
      },
      replacement: {
        startAt: first.startAt,
        endAt: first.endAt,
        resourceName: target.staffName,
        resourceId: target.staffId,
      },
    };
    let writes = 0;
    let stale = true;
    let denied = false;
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === "fonts.googleapis.com")
        return route.fulfill({ contentType: "text/css", body: "" });
      if (url.origin !== new URL(baseURL).origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const path = url.pathname.slice(4);
      const respond = (json: unknown, status = 200) => route.fulfill({ status, json });
      if (path === "/workspaces") return respond({ workspaces: [workspace] });
      if (path.endsWith("/config"))
        return respond({
          workspaceId: workspace.id,
          currentUser: { isWorkspaceAdmin: true },
          operationalPackage: {
            packageId: "internal-operations",
            client: "openbuk-web",
            experiences: [
              {
                id: "schedule",
                label: "Schedule",
                availability: { status: "available", route: "/openbuk/app" },
              },
            ],
          },
        });
      if (path === "/openbuk/studio")
        return respond({
          canManage: true,
          studio: {
            ...service,
            staffId,
            staffName,
            timezone,
            studioName: workspace.name,
            slug: "linden",
          },
        });
      if (path === "/openbuk/setup") return respond({ draft: null });
      if (path === "/openbuk/agenda")
        return respond({
          timezone,
          services: [{ ...service, staff }],
          selection: { serviceId, staffId },
          days: [{ day, appointments: visits, slots: [] }],
        });
      if (path === "/openbuk/agenda/coverage") {
        if (denied) return respond({ message: "Denied" }, 403);
        const body = route.request().postDataJSON();
        return respond(body.bookingId === first.id ? [preview] : []);
      }
      if (path === "/openbuk/booking-changes/apply") {
        expect(route.request().postDataJSON()).toEqual(preview);
        writes++;
        if (stale) return respond({ message: "Booking:ReviewStale" }, 409);
        Object.assign(first, target, { absenceVersion: undefined });
        return respond({ bookingId: first.id, appointment: preview.replacement });
      }
      return route.abort();
    });
    const capture = async (name: string) => {
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
      ).toBe(true);
      const path = testInfo.outputPath(name + ".png");
      await page.screenshot({ path, fullPage: true, animations: "disabled" });
      await testInfo.attach(name, { path, contentType: "image/png" });
    };
    await page.goto("/app?lang=" + locale);
    const buttons = page.getByRole("button", { name: cover, exact: true });
    const editor = page.locator(".coverage-editor");
    const backButton = editor.getByRole("button", { name: back, exact: true });
    await expect(buttons).toHaveCount(2);
    await page.locator('input[type="date"]').first().fill(day);
    await expect(buttons).toHaveCount(2);
    await capture("conflicts");
    await buttons.nth(1).click();
    await expect(editor.getByRole("status")).toHaveText(/Nobody|Vertretung verfügbar|Không có ai/);
    await expect(editor.getByRole("combobox")).toHaveCount(0);
    await backButton.click();
    await expect(buttons.nth(1)).toBeFocused();
    expect(writes).toBe(0);
    for (const conflict of [true, false]) {
      stale = conflict;
      await buttons.first().focus();
      await page.keyboard.press("Enter");
      const save = editor.getByRole("button", { name: confirm, exact: true });
      await expect(save).toBeDisabled();
      await editor.getByRole("combobox").selectOption({ label: "Sofia" });
      await expect(editor.getByText("Mara → Sofia")).toBeVisible();
      if (conflict) await capture("preview");
      await save.click();
      if (conflict) {
        await expect(editor.getByRole("alert")).toBeVisible();
        await expect(save).toHaveCount(0);
        await backButton.click();
        await expect(buttons).toHaveCount(2);
      }
    }
    await expect(buttons).toHaveCount(1);
    await expect(page.getByRole("article").first()).toContainText("Sofia");
    await capture("covered");
    denied = true;
    await buttons.click();
    await expect(editor.getByRole("alert")).toBeVisible();
    await expect(editor.getByRole("combobox")).toHaveCount(0);
    expect(writes).toBe(2);
  });
}
