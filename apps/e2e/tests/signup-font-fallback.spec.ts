import { expect, test } from "@playwright/test";

// Run against the built web app to exercise Vite's lazy stylesheet preload.
for (const width of [390, 1440]) {
  test(`signup stays usable without remote fonts at ${width}px`, async ({ page, baseURL }) => {
    const signup = new URL("/auth/signup", baseURL);
    await page.setViewportSize({ width, height: 900 });
    await page.route("**/*", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() !== "GET" || url.origin !== signup.origin) {
        return route.abort();
      }
      return route.continue();
    });

    await page.goto(signup.href);
    const email = page.locator('form input[type="email"]');
    await expect(email).toBeVisible();
    await expect(email).toBeEditable();
    await email.fill("example@example.invalid");
    await expect(email).toHaveValue("example@example.invalid");
  });
}
