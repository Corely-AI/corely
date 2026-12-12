import { mkdirSync } from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/**
 * Corely Office discovery and service pages (#723). Run against a landing build:
 *   BASE_URL=http://127.0.0.1:4181 pnpm --filter @corely/e2e exec playwright test \
 *     tests/landing-corely-office.spec.ts --project chromium
 * Set OFFICE_SCREENSHOT_DIR to also save the review screenshots.
 */

const pages = [
  {
    locale: "vi",
    path: "/vi/corely-office",
    title: "Dịch vụ giấy tờ cho chủ tiệm tại Đức – Corely Office",
    h1: "Hỗ trợ giấy tờ hàng tháng cho chủ tiệm tại Đức",
    primary: "Đăng ký cuộc gọi 15 phút",
    sample: "Xem mẫu bàn giao",
  },
  {
    locale: "de",
    path: "/de/corely-office",
    title: "Büroservice auf Vietnamesisch in Deutschland – Corely Office",
    h1: "Büroservice auf Vietnamesisch für kleine Betriebe in Deutschland",
    primary: "15-minütiges Gespräch anfragen",
    sample: "Beispiel ansehen",
  },
  {
    locale: "en",
    path: "/office",
    title: "Vietnamese paperwork support in Germany – Corely Office",
    h1: "Monthly paperwork help in Vietnamese for businesses in Germany",
    primary: "Request a 15-minute call",
    sample: "See a sample handover",
  },
] as const;

const alternates = {
  vi: "https://corely.one/vi/corely-office",
  de: "https://corely.one/de/corely-office",
  en: "https://corely.one/office",
  "x-default": "https://corely.one/office",
};

const screenshotDir = process.env.OFFICE_SCREENSHOT_DIR;
async function capture(page: Page, name: string, fullPage = false) {
  if (!screenshotDir) return;
  mkdirSync(screenshotDir, { recursive: true });
  await page.screenshot({ path: path.join(screenshotDir, `${name}.png`), fullPage });
}

async function expectNoHorizontalOverflow(page: Page) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
}

const promo = (page: Page) => page.locator('a[data-office-link="hero"]');
const footerLink = (page: Page) => page.locator('a[data-office-link="footer"]');

test.describe("homepage Corely Office discovery", () => {
  for (const { locale, href, cta } of [
    { locale: "en", href: "/office", cta: "See how it works" },
    { locale: "vi", href: "/vi/corely-office", cta: "Xem dịch vụ" },
    { locale: "de", href: "/de/corely-office", cta: "Zum Büroservice" },
    { locale: "fr", href: "/office", cta: "Voir comment ça marche (en anglais)" },
  ]) {
    test(`links ${locale} visitors to the right service page`, async ({ page }) => {
      await page.goto(`/?lang=${locale}`);
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(promo(page)).toHaveAttribute("href", href);
      await expect(promo(page)).toContainText("Corely Office");
      await expect(promo(page)).toContainText(cta);
      await expect(footerLink(page)).toHaveAttribute("href", href);
      await expect(promo(page)).toHaveAttribute("hreflang", href === "/office" ? "en" : locale);
    });
  }

  test("updates destinations when the language changes and keeps existing hero actions", async ({
    page,
  }) => {
    await page.goto("/?lang=en");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Your business.Better connected."
    );
    await page.locator("#home-language").selectOption("vi");
    await expect(promo(page)).toHaveAttribute("href", "/vi/corely-office");
    await page.locator("#home-language").selectOption("de");
    await expect(promo(page)).toHaveAttribute("href", "/de/corely-office");
    await expect(footerLink(page)).toHaveAttribute("href", "/de/corely-office");
    await page.locator("#home-language").selectOption("es");
    await expect(promo(page)).toHaveAttribute("href", "/office");
    await page.locator("#home-language").selectOption("en");

    const hero = page.locator(".hero-actions");
    await expect(hero.getByRole("link", { name: "Explore the apps" })).toHaveAttribute(
      "href",
      "#apps"
    );
    await expect(hero.getByRole("link", { name: "Get implementation help" })).toHaveAttribute(
      "href",
      "#services"
    );
    await page.locator(".nav-actions [data-contact]").click();
    await expect(page.locator("#brief-dialog")).toBeVisible();
    await expect(page.locator("#brief-form")).toHaveAttribute("method", "dialog");
    await page.keyboard.press("Escape");

    await promo(page).click();
    await expect(page).toHaveURL(/\/office$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(pages[2].h1);
  });

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1366, height: 768 },
  ]) {
    test(`shows the announcement on first paint at ${viewport.width}×${viewport.height}`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      for (const locale of ["vi", "de", "en"]) {
        await page.goto(`/?lang=${locale}`);
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        await page.evaluate(() => document.fonts.ready);
        const box = await promo(page).boundingBox();
        const heading = await page.getByRole("heading", { level: 1 }).boundingBox();
        expect(box, "announcement rendered").not.toBeNull();
        expect(heading, "headline rendered").not.toBeNull();
        // Name, benefit and link are inside the first viewport, above the headline.
        expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
        expect(box!.y + box!.height).toBeLessThanOrEqual(heading!.y);
        expect(heading!.y).toBeLessThan(viewport.height);
        await expectNoHorizontalOverflow(page);
        await capture(page, `home-${locale}-${viewport.width}x${viewport.height}`);
      }
    });
  }

  test("wraps without overflow at 320px and exposes a visible focus ring", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto("/?lang=vi");
    await expect(page.locator("html")).toHaveAttribute("lang", "vi");
    await expectNoHorizontalOverflow(page);
    await capture(page, "home-vi-320");
    await page.setViewportSize({ width: 683, height: 384 });
    await expectNoHorizontalOverflow(page);
    await page.setViewportSize({ width: 320, height: 700 });
    await promo(page).focus();
    const outline = await promo(page).evaluate((element) => getComputedStyle(element).outlineStyle);
    expect(outline).toBe("solid");
    await capture(page, "home-vi-320-focus");
  });
});

test.describe("Corely Office service pages", () => {
  for (const office of pages) {
    test(`${office.locale}: serves complete HTML before JavaScript`, async ({ request }) => {
      const response = await request.get(office.path);
      expect(response.status()).toBe(200);
      const html = await response.text();
      expect(html).toContain(`<html lang="${office.locale}">`);
      expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
      expect(html).toContain(`<title>${office.title}</title>`);
      expect(html.match(/rel="canonical"/g)).toHaveLength(1);
      expect(html).toContain(`<link rel="canonical" href="${alternates[office.locale]}" />`);
      for (const [lang, url] of Object.entries(alternates)) {
        expect(html).toContain(`<link rel="alternate" hreflang="${lang}" href="${url}" />`);
      }
      expect(html).toContain(`<meta property="og:url" content="${alternates[office.locale]}" />`);
      expect(html).toContain(
        `<meta property="og:image" content="https://corely.one/office/corely-office-${office.locale}.png" />`
      );
      expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
      expect(html).not.toContain("noindex");
      for (const id of ["example", "offer", "scope", "faq", "contact"]) {
        expect(html).toContain(`id="${id}"`);
      }
      expect(html).toContain("mailto:hi@corely.one?subject=");
      expect(html).toContain('href="https://wa.me/4915121751791?text=');
      // Pilot prices are not approved: no numeric prices anywhere in the HTML.
      expect(html).not.toMatch(/€|\bEUR\b|\d+\s*\/\s*(month|tháng|Monat)/i);
      expect(html).not.toContain("<form");

      const json = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
      expect(json).not.toBeNull();
      const data = JSON.parse(json![1]) as { "@graph": { "@type": string; inLanguage?: string }[] };
      const types = data["@graph"].map((node) => node["@type"]);
      expect(types).toEqual(["Organization", "Service", "WebPage"]);
      expect(types).not.toContain("Offer");
      expect(data["@graph"][2].inLanguage).toBe(office.locale);

      const image = await request.get(`/office/corely-office-${office.locale}.png`);
      expect(image.status()).toBe(200);
      expect(image.headers()["content-type"]).toContain("image/png");
    });
  }

  test("keeps the URL language and works without JavaScript", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/de/corely-office");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(pages[1].h1);
    await page.locator(".office-actions").getByRole("link", { name: pages[1].sample }).click();
    await expect(page).toHaveURL(/#example$/);
    await expect(page.locator("#example")).toBeInViewport();
    await expect(page.getByRole("link", { name: "E-Mail an Corely Office" })).toHaveAttribute(
      "href",
      /^mailto:hi@corely\.one\?subject=Corely%20Office%20%E2%80%93%20Gespr%C3%A4chsanfrage/
    );
    await expect(page.locator('.office-address[href^="mailto:"]')).toHaveText("hi@corely.one");
    const whatsapp = page.getByRole("link", { name: "Nachricht per WhatsApp" });
    await expect(whatsapp).toHaveAttribute(
      "href",
      /^https:\/\/wa\.me\/4915121751791\?text=Hallo%20Corely%20Office/
    );
    await expect(whatsapp).toHaveAttribute("rel", "noopener noreferrer");
    await expect(page.getByRole("link", { name: "+49 1512 1751791", exact: true })).toBeVisible();
    await context.close();
  });

  test("ignores a saved homepage language and switches between equivalent pages", async ({
    page,
  }) => {
    await page.goto("/?lang=de");
    await page.locator("#home-language").selectOption("de");
    await page.goto("/vi/corely-office");
    await expect(page.locator("html")).toHaveAttribute("lang", "vi");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(pages[0].h1);

    const languages = page.getByRole("navigation", { name: "Chọn ngôn ngữ" });
    await expect(languages.getByRole("link", { name: "Tiếng Việt" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    await languages.getByRole("link", { name: "English" }).click();
    await expect(page).toHaveURL(/\/office$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await page
      .getByRole("navigation", { name: "Choose language" })
      .getByRole("link", { name: "Deutsch" })
      .click();
    await expect(page).toHaveURL(/\/de\/corely-office$/);
    await expect(page.getByRole("link", { name: "Corely Startseite" }).first()).toHaveAttribute(
      "href",
      "/"
    );
  });

  test("moves to the contact and sample anchors and has no accessibility violations", async ({
    page,
  }) => {
    // Reduced motion makes anchor jumps immediate, so screenshots show the final position.
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const office of pages) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(office.path);
      await page.evaluate(() => document.fonts.ready);
      await expectNoHorizontalOverflow(page);
      await capture(page, `office-${office.locale}-390x844`);
      await capture(page, `office-${office.locale}-390-full`, true);

      await page.getByRole("link", { name: office.primary }).click();
      await expect(page).toHaveURL(/#contact$/);
      await expect(page.locator("#contact")).toBeInViewport();
      await expect(page.locator(".office-copy-button")).toBeVisible();
      await capture(page, `office-${office.locale}-contact`);

      await page.goto(office.path);
      await page.locator(".office-actions").getByRole("link", { name: office.sample }).click();
      await expect(page.locator("#example")).toBeInViewport();

      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations.map((violation) => violation.id)).toEqual([]);

      await page.setViewportSize({ width: 1366, height: 768 });
      await page.goto(office.path);
      await expectNoHorizontalOverflow(page);
      await capture(page, `office-${office.locale}-1366x768`);
      if (office.locale === "vi") {
        await capture(page, "office-vi-1366-full", true);
      }
      // 683px is 200% zoom of a 1366px window.
      for (const width of [683, 320]) {
        await page.setViewportSize({ width, height: 700 });
        await expectNoHorizontalOverflow(page);
      }
    }
  });

  test("lists the canonical URLs in the sitemap and keeps existing routes", async ({ request }) => {
    const sitemap = await (await request.get("/sitemap.xml")).text();
    for (const url of Object.values(alternates).slice(0, 3)) {
      expect(sitemap).toContain(`<loc>${url}</loc>`);
    }
    for (const route of [
      "/",
      "/crm",
      "/privacy",
      "/blog",
      "/guides/self-hosting-business-apps-checklist",
    ]) {
      expect((await request.get(route)).status(), route).toBe(200);
    }
  });
});
