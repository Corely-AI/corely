import { expect, test } from "@playwright/test";

for (const scenario of [
  { lang: "en", width: 1440, trigger: "Preview Booking", label: "Create account" },
  { lang: "de", width: 390, trigger: "Terminbuchung entdecken", label: "Konto erstellen" },
]) {
  test(`Booking offers direct signup in ${scenario.lang}`, async ({ page }, testInfo) => {
    const signupUrl = `https://app.corely.one/auth/signup?src=coach&lang=${scenario.lang}`;
    await page.setViewportSize({ width: scenario.width, height: 844 });
    // Assert the navigation without contacting the account service.
    await page.route("https://app.corely.one/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "<title>Signup destination</title>" })
    );
    await page.goto(`/?lang=${scenario.lang}`);
    const trigger = page.getByRole("button", { name: scenario.trigger, exact: true });
    await trigger.click();
    const dialog = page.getByRole("dialog");
    const signup = dialog.getByRole("link", { name: scenario.label, exact: true });
    await expect(signup).toHaveAttribute("href", signupUrl);
    await expect(dialog.locator(".callout")).toBeVisible();
    await expect(dialog.locator("[data-contact]")).toBeVisible();
    await expect(dialog.locator('a[href="https://github.com/Corely-AI/corely"]')).toBeVisible();
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(signup).toBeFocused();
    await signup.scrollIntoViewIfNeeded();
    await testInfo.attach("Booking signup", {
      body: await page.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(signupUrl);
  });
}

test("switching previews removes the Booking signup action", async ({ page }) => {
  await page.goto("/?lang=en");
  await page.getByRole("button", { name: "Explore booking" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("link", { name: "Create account" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Preview Invoices" }).click();
  await expect(dialog.getByRole("heading", { name: "Invoices" })).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Create account" })).toHaveCount(0);
  await expect(dialog.getByRole("link", { name: "Explore the source" })).toBeVisible();
  await dialog.getByRole("button", { name: "Plan your setup" }).click();
  await expect(page.getByRole("dialog", { name: /What would you like/ })).toBeVisible();
});
