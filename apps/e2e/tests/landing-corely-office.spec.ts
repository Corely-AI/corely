import { mkdirSync } from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/**
 * Corely Office discovery and service pages (#723).
 * See apps/landing/README.md for the two-server setup. BASE_URL targets the
 * default pilot and OFFICE_PREVIEW_URL targets the monthly offer preview.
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
const officeTab = (page: Page) => page.locator('[aria-controls="hero-slide-office"]');
const officeSlide = (page: Page) => page.locator("#hero-slide-office");
const officeMenuLinks = (page: Page) => page.locator('a[data-office-link="nav"]');
const footerLink = (page: Page) => page.locator('a[data-office-link="footer"]');

function expectOfficeEmail(html: string, address: string) {
  const recipients = [...html.matchAll(/href="mailto:([^?"]+)/g)].map((match) => match[1]);
  expect([...new Set(recipients)]).toEqual([address]);
  expect(html).toContain(`data-copy-email="${address}"`);
  expect(html).toContain(`"email": "${address}"`);
}

test.describe("homepage Corely Office discovery", () => {
  test.use({ reducedMotion: "reduce" });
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
      await expect(officeSlide(page)).toContainText("Corely Office");
      for (const link of await officeMenuLinks(page).all()) {
        await expect(link).toHaveAttribute("href", href);
        await expect(link).toHaveAttribute("hreflang", href === "/office" ? "en" : locale);
      }
      await expect(promo(page)).toContainText(cta);
      await expect(footerLink(page)).toHaveAttribute("href", href);
      await expect(promo(page)).toHaveAttribute("hreflang", href === "/office" ? "en" : locale);
    });
  }

  test("updates destinations when the language changes and keeps the hero anchors", async ({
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
    await expect(hero.getByRole("link", { name: "See the apps" })).toHaveAttribute("href", "#apps");
    await expect(hero.getByRole("link", { name: "Plan onboarding" })).toHaveAttribute(
      "href",
      "#services"
    );
    await page.locator(".final-actions [data-contact]").click();
    await expect(page.locator("#brief-dialog")).toBeVisible();
    await expect(page.locator("#brief-form")).toHaveAttribute("method", "dialog");
    await page.keyboard.press("Escape");

    await officeTab(page).click();
    await promo(page).click();
    await expect(page).toHaveURL(/\/office$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(pages[2].h1);
  });

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1366, height: 768 },
  ]) {
    test(`puts Office second and links from the menu at ${viewport.width}px`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto("/?lang=vi");
      await expect(page.locator("html")).toHaveAttribute("lang", "vi");
      await expect(page.locator(".office-promo-row")).toHaveCount(0);
      await expect(page.locator(".hero-slide.is-active")).toHaveAttribute("id", "hero-slide-apps");
      expect(
        await page
          .locator(".hero-slider-tab")
          .evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-controls")))
      ).toEqual(["hero-slide-apps", "hero-slide-office", "hero-slide-coaching", "hero-slide-crm"]);
      await officeTab(page).press("Enter");
      await expect(officeTab(page)).toHaveAttribute("aria-current", "true");
      await expect(officeSlide(page)).toBeVisible();
      await expect(promo(page)).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await capture(page, `home-office-slide-${viewport.width}`);

      const mobile = viewport.width === 390;
      if (mobile) {
        await page.locator("#menu-toggle").click();
      }
      const entry = page.locator(mobile ? "#mobile-nav" : ".nav-links").getByRole("link", {
        name: "Corely Office",
        exact: true,
      });
      await expect(entry).toBeVisible();
      await entry.click();
      await expect(page).toHaveURL(/\/vi\/corely-office$/);
    });
  }

  test("keeps the Office slide inside a 320px layout with keyboard focus", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto("/?lang=vi");
    await expect(page.locator("html")).toHaveAttribute("lang", "vi");
    await officeTab(page).press("Enter");
    await expectNoHorizontalOverflow(page);
    await officeTab(page).focus();
    const outline = await officeTab(page).evaluate(
      (element) => getComputedStyle(element).outlineStyle
    );
    expect(outline).toBe("solid");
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
      expectOfficeEmail(html, "hi@corely.one");
      expect(html).toContain('href="https://wa.me/4915121751791?text=');
      // Pilot prices are not approved: no numeric prices anywhere in the HTML.
      expect(html).not.toMatch(/€|\bEUR\b|\d+\s*\/\s*(month|tháng|Monat)/i);
      expect(html).not.toContain("<form");
      expect(html).not.toContain("-preview.png");

      const json = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
      expect(json).not.toBeNull();
      const data = JSON.parse(json![1]) as { "@graph": { "@type": string; inLanguage?: string }[] };
      const types = data["@graph"].map((node) => node["@type"]);
      expect(types).toEqual(["Organization", "WebSite", "Service", "WebPage"]);
      expect(types).not.toContain("Offer");
      expect(data["@graph"].find((node) => node["@type"] === "WebPage")?.inLanguage).toBe(
        office.locale
      );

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
    test.setTimeout(60_000);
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

const monthlyURL = process.env.OFFICE_PREVIEW_URL;
test.describe("Corely Office monthly offer preview", () => {
  test.skip(!monthlyURL, "Set OFFICE_PREVIEW_URL to the local office-preview build.");
  test.use({ baseURL: monthlyURL });

  const widths = [
    { width: 320, height: 700 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1366, height: 768 },
  ];

  test("localizes the priced Office slide and follows its genuine href", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const locale of ["en", "vi", "de", "es", "fr", "it", "pl", "pt-PT", "ru", "tr"]) {
      await page.goto(locale === "en" ? "/" : `/?lang=${locale}`);
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      const href = locale === "vi" || locale === "de" ? `/${locale}/corely-office` : "/office";
      await expect(promo(page)).toHaveAttribute("href", href);
      await expect(footerLink(page)).toHaveAttribute("href", href);
      await officeTab(page).click();
      const heading = officeSlide(page).getByRole("heading", { level: 2 });
      await expect(heading).toContainText("49");
      await expect(heading).not.toContainText(
        locale === "en" ? "{price}" : "bookkeeping in Germany"
      );
      const primaryLocale = ["en", "vi", "de"].includes(locale);
      for (const viewport of primaryLocale ? widths : [widths[3]]) {
        await page.setViewportSize(viewport);
        await expect(promo(page)).toBeVisible();
        await expectNoHorizontalOverflow(page);
        if (primaryLocale && [390, 1366].includes(viewport.width)) {
          await capture(page, `monthly-home-${locale}-${viewport.width}`);
        }
      }
    }
    await page.setViewportSize(widths[1]);
    await page.goto("/?lang=vi");
    await officeTab(page).click();
    await expect(officeSlide(page).getByRole("heading")).toHaveText(
      "Dịch vụ kế toán hàng tháng tại Đức – từ 49€/tháng"
    );
    await expect(promo(page)).toHaveText("Xem cách Corely hỗ trợ");
    await promo(page).click();
    await expect(page).toHaveURL(/\/vi\/corely-office$/);
    await expect(
      page.getByRole("link", { name: "Nhắn WhatsApp cho Ha", exact: true }).first()
    ).toBeInViewport();
    await expect(
      page.getByRole("link", { name: "Gửi email cho Ha", exact: true }).first()
    ).toBeInViewport();
  });

  for (const [locale, url, title, rate, cashCount] of [
    [
      "vi",
      "/vi/corely-office",
      "Dịch vụ kế toán tại Đức từ 49€/tháng | Corely Office",
      "49€/tháng",
      "đếm tiền trong két",
    ],
    [
      "de",
      "/de/corely-office",
      "Monatliche Buchhaltung in Deutschland ab 49 € im Monat | Corely Office",
      "49 € im Monat",
      "tatsächlich gezählten Bargeld",
    ],
    [
      "en",
      "/office",
      "Monthly bookkeeping in Germany from €49/month | Corely Office",
      "€49/month",
      "the cash you count",
    ],
  ] as const) {
    test(`${locale}: renders a complete priced offer, sample and exclusions`, async ({
      page,
      request,
    }) => {
      const response = await request.get(url);
      const html = await response.text();
      expect(response.status()).toBe(200);
      expect(html).toContain(`<title>${title}</title>`);
      expect(html).toContain(`rel="canonical" href="${alternates[locale]}"`);
      expect(html).toContain('content="noindex, follow"');
      expect(html).toContain('"@type": "Country"');
      expect(html).not.toContain('"@type": "Offer"');
      expect(html).not.toContain("Berlin");
      expect(html).not.toContain("<form");
      expectOfficeEmail(html, "ha@corely.one");
      for (const [language, destination] of Object.entries(alternates)) {
        expect(html).toContain(`rel="alternate" hreflang="${language}" href="${destination}"`);
      }
      const shareURL = `/office/corely-office-${locale}-preview.png`;
      expect(html).toContain(`content="https://corely.one${shareURL}"`);
      const share = await request.get(shareURL);
      expect(share.headers()["content-type"]).toContain("image/png");
      const image = await share.body();
      expect([image.readUInt32BE(16), image.readUInt32BE(20)]).toEqual([1200, 630]);

      await page.goto(url);
      await expect(page.locator("h1")).toContainText(rate);
      await expect(page.locator("#offer-monthly")).toContainText(rate);
      await expect(page.locator("#scope")).toBeVisible();
      const cashBookBenefit = page
        .locator("#offer")
        .getByRole("listitem")
        .filter({ hasText: "Kassenbuch" });
      await expect(cashBookBenefit).toBeVisible();
      await expect(page.locator(".office-setup")).not.toContainText(/49/);
      await expect(page.locator("#faq details[open]")).toHaveCount(0);
      await expect(page.locator("#how ol li")).toHaveCount(3);
      await expect(page.locator(".office-cash-increase td")).toHaveText(/170/);
      await expect(page.locator(".office-handover")).toContainText(/23.*24/);
      await expect(page.locator("#example blockquote[lang=vi]")).toHaveCount(2);

      for (const viewport of widths) {
        await page.setViewportSize(viewport);
        await expectNoHorizontalOverflow(page);
        await expect(page.locator(".office-hero .btn-whatsapp")).toBeInViewport();
        await expect(page.locator(".office-hero .btn-outline")).toBeInViewport();
        if ([390, 1366].includes(viewport.width)) {
          await capture(page, `monthly-office-${locale}-${viewport.width}`);
          if (locale === "vi") {
            await capture(page, `monthly-office-vi-${viewport.width}-full`, true);
          }
        }
      }

      const cashBookFAQ = page
        .locator("#faq details")
        .filter({ has: page.locator("summary").filter({ hasText: "Kassenbuch" }) });
      await cashBookFAQ.locator("summary").press("Enter");
      await expect(cashBookFAQ.getByText(cashCount, { exact: false })).toBeVisible();

      if (screenshotDir && locale === "de") {
        for (const viewport of widths.filter(({ width }) => [390, 1366].includes(width))) {
          await page.setViewportSize(viewport);
          await cashBookBenefit.scrollIntoViewIfNeeded();
          await capture(page, `monthly-office-kassenbuch-offer-${viewport.width}`);
        }
      }

      // Desktop at 200% zoom has roughly half the available CSS width and height.
      await page.setViewportSize({ width: 683, height: 384 });
      await expectNoHorizontalOverflow(page);
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations.map(({ id }) => id)).toEqual([]);
    });
  }

  test("waits for a play gesture with reduced motion and offers a link if media fails", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize(widths[3]);
    await page.route("**/corely-office-vi-short-v1.mp4", (route) => route.abort());
    await page.goto("/vi/corely-office");

    const player = page.locator("[data-office-video]");
    const video = player.locator("video");
    const play = player.getByRole("button", { name: "Phát video" });
    await expect(play).toBeVisible();
    await expect(video).not.toHaveAttribute("src", /.+/);
    await expect(page.locator(".office-hero .btn-whatsapp")).toBeInViewport();

    await play.press("Enter");
    await expect(video).toHaveAttribute("src", /corely-office-vi-short-v1\.mp4$/);
    await expect(video).toHaveJSProperty("muted", true);
    await expect(player.getByRole("link", { name: "Mở video" })).toBeVisible();
  });

  test("keeps the Vietnamese video off the homepage and other locales", async ({ page }) => {
    for (const url of ["/?lang=vi", "/de/corely-office", "/office"]) {
      await page.goto(url);
      await expect(page.locator("[data-office-video]")).toHaveCount(0);
    }
    const pilotURL = process.env.BASE_URL || "http://127.0.0.1:4181";
    await page.goto(new URL("/vi/corely-office", pilotURL).href);
    await expect(page.locator("[data-office-video]")).toHaveCount(0);
  });

  test("keeps Vietnamese inquiries, disclosures and the handbook usable without JavaScript", async ({
    browser,
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    try {
      await page.goto(new URL("/vi/corely-office", monthlyURL).href);
      const hero = page.locator(".office-hero");
      const inquiry =
        "Chào Ha, tôi muốn hỏi giá dịch vụ kế toán từ 49€/tháng. Tôi cần cho biết những gì?";
      const whatsapp = new URL(
        (await hero.getByText("Nhắn WhatsApp cho Ha", { exact: true }).getAttribute("href"))!
      );
      const email = new URL(
        (await hero.getByText("Gửi email cho Ha", { exact: true }).getAttribute("href"))!
      );
      expect(whatsapp.origin + whatsapp.pathname).toBe("https://wa.me/4915121751791");
      expect(whatsapp.searchParams.get("text")).toBe(inquiry);
      expect(email.pathname).toBe("ha@corely.one");
      expect(email.searchParams.get("subject")).toBe("Hỏi giá dịch vụ kế toán hàng tháng tại Đức");
      expect(email.searchParams.get("body")).toBe(inquiry);

      await hero.getByRole("link", { name: "Xem ví dụ của chị Mai" }).press("Enter");
      await expect(page).toHaveURL(/#example$/);
      await page.getByText("Xem mẫu tiếng Đức", { exact: true }).press("Enter");
      await expect(page.locator(".office-handover blockquote[lang=de]")).toBeVisible();
      await page.getByText("Xem chi tiết", { exact: true }).press("Enter");
      await expect(page.locator(".office-status-row")).toHaveCount(5);
      await page.getByText("Tôi chưa có người làm thuế thì sao?", { exact: true }).press("Enter");
      await expect(
        page.getByRole("link", { name: "cách tìm và mẫu thư tiếng Đức" })
      ).toHaveAttribute("href", "/vi/so-tay");
      await expect(page.locator("[data-copy-email]")).toBeHidden();
      await expect(page.locator('#contact .office-address[href^="mailto:"]')).toHaveText(
        "ha@corely.one"
      );
    } finally {
      await context.close();
    }
  });

  for (const clipboardWorks of [true, false]) {
    test(`email copy ${clipboardWorks ? "writes the address" : "leaves a manual fallback on error"}`, async ({
      page,
      context,
    }) => {
      if (clipboardWorks) {
        await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      } else {
        await page.addInitScript(() => {
          Object.defineProperty(navigator.clipboard, "writeText", {
            value: () => Promise.reject(new Error("synthetic clipboard denial")),
          });
        });
      }
      await page.goto("/vi/corely-office#contact");
      await page.getByRole("button", { name: "Sao chép", exact: true }).press("Enter");
      await expect(page.locator(".office-copy-status")).toContainText(
        clipboardWorks ? "Đã sao chép" : "sao chép thủ công"
      );
      if (clipboardWorks) {
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("ha@corely.one");
      }
    });
  }
});
