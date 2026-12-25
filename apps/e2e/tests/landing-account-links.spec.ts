import { expect, test, type Locator } from "@playwright/test";

for (const [lang, width] of [
  ["en", 1440],
  ["de", 390],
] as const) {
  test(`account links in ${lang} at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    // Keep the hero carousel on the slide under test.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/*", (route) => {
      const host = new URL(route.request().url()).hostname;
      return ["127.0.0.1", "localhost"].includes(host) ? route.continue() : route.abort();
    });
    await page.addInitScript(() => {
      const clicks: string[] = [];
      Object.assign(window, { clicks });
      for (const name of ["signup_click", "signin_click"]) {
        window.addEventListener(name, (event) => {
          clicks.push(name + ":" + (event as CustomEvent<{ src: string }>).detail.src);
        });
      }
      document.addEventListener("click", (event) => {
        if (event.target instanceof Element && event.target.closest("a[data-account]")) {
          event.preventDefault();
        }
      });
    });
    await page.goto("/?lang=" + lang);
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    const readClicks = () => page.evaluate(() => Reflect.get(window, "clicks") as string[]);
    const expected: string[] = [];
    expect(await readClicks()).toEqual([]);
    const signup = lang === "de" ? "Konto erstellen" : "Create account";
    const signin = lang === "de" ? "Anmelden" : "Sign in";
    async function verify(container: Locator, src: string, login = false) {
      const link = container.getByRole("link", { name: login ? signin : signup, exact: true });
      await expect(link).toHaveAttribute(
        "href",
        `https://app.corely.one/${login ? "" : "auth/signup"}?src=${src}&lang=${lang}`
      );
      if (src === "header") {
        await expect(link).toBeInViewport({ ratio: 1 });
        expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      }
      for (const activate of [() => link.click(), () => link.press("Enter")]) {
        await activate();
        expected.push((login ? "signin_click:" : "signup_click:") + src);
        expect(await readClicks()).toEqual(expected);
      }
    }
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width
    );
    await testInfo.attach("Account navigation", {
      body: await page.screenshot({ animations: "disabled" }),
      contentType: "image/png",
    });
    await verify(page.locator("header"), "header", true);
    await verify(page.locator("header"), "header");
    await page.locator('[aria-controls="hero-slide-apps"]').click();
    const hero = page.locator("#hero-slide-apps .hero-actions");
    await verify(hero, "hero");
    await expect(hero.locator('[href="#apps"]')).toHaveText(
      lang === "de" ? "Apps ansehen" : "See the apps"
    );
    for (const hash of ["#apps", "#services"]) {
      await hero.locator(`[href="${hash}"]`).press("Enter");
      await expect(page).toHaveURL(new RegExp(hash + "$"));
    }
    for (const size of ["solo", "small", "growing"]) {
      await page.locator("#growth-" + size).click();
      await verify(page.locator("#growth-panel"), "team_size");
    }
    await verify(page.locator(".final-actions"), "closing");
    await page.locator(".final-actions [data-contact]").press("Enter");
    await expect(page.locator("#brief-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await verify(page.locator("footer"), "footer", true);
    await verify(page.locator("footer"), "footer");
    await page.locator('[data-app="booking"]').first().click();
    await verify(page.locator("#content-dialog"), "coach");
  });
}
