import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test as base, type Page, type Route } from "@playwright/test";

const token = "phc_OnlySyntheticLandingTestingKey01";
const settings = "Analytics preferences";
const consentKey = "corely-landing-analytics-choice-v2";
const officeConsentKey = "corely-landing-analytics-choice";
const sessionKey = "corely-landing-analytics-session";
const chunk = /\/landing-assets\/posthog-[^/]+\.js(?:\?|$)/;
const posthogHost = /(?:^|\.)posthog\.com$/;

type EventPayload = {
  event: string;
  properties: Record<string, unknown>;
};

type AnalyticsTraffic = {
  events: EventPayload[];
  requests: string[];
  referrers: string[];
  sdkChunks: string[];
  blocked: boolean;
};

const test = base.extend<{ traffic: AnalyticsTraffic }>({
  traffic: async ({ context }, use) => {
    const traffic: AnalyticsTraffic = {
      events: [],
      requests: [],
      referrers: [],
      sdkChunks: [],
      blocked: false,
    };
    // Let the installed SDK exercise its normal human capture path for synthetic tests.
    await context.addInitScript(() => {
      Object.defineProperty(navigator, "webdriver", { get: () => false });
      Object.defineProperty(navigator, "userAgentData", {
        get: () => ({ brands: [{ brand: "Chromium", version: "143" }] }),
      });
    });
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.hostname === "127.0.0.1") {
        if (chunk.test(url.pathname)) {
          traffic.sdkChunks.push(url.pathname);
        }
        await route.continue();
        return;
      }
      if (!posthogHost.test(url.hostname)) {
        await route.abort();
        return;
      }
      const headers = await request.allHeaders();
      const cors = {
        "access-control-allow-origin": headers.origin ?? "*",
        "access-control-allow-credentials": "true",
        "access-control-allow-methods": "POST, OPTIONS",
        "access-control-allow-headers": "content-type",
      };
      if (request.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: cors });
        return;
      }
      traffic.requests.push(url.href);
      traffic.referrers.push(headers.referer ?? "");
      expect(url.origin).toBe("https://eu.i.posthog.com");
      expect(url.pathname).toBe("/e/");
      expect(url.searchParams.get("beacon")).toBe("1");
      expect(url.searchParams.get("ip")).toBe("0");
      expect(request.method()).toBe("POST");
      const payload = request.postDataJSON() as EventPayload;
      expect(payload.properties.token).toBe(token);
      traffic.events.push(payload);
      if (traffic.blocked) {
        await route.abort("blockedbyclient");
      } else {
        await route.fulfill({ json: { status: 1 }, headers: cors });
      }
    });
    await use(traffic);
  },
});

test.use({ reducedMotion: "reduce" });

const officeTab = (page: Page) => page.locator('[aria-controls="hero-slide-office"]');

// Simulate the external app handoff while leaving the production event listener active.
async function clickContact(page: Page, selector: string, value?: string) {
  const link = page.locator(selector).first();
  await expect(link).toBeVisible();
  await link.evaluate((element, href) => {
    if (href) {
      element.setAttribute("href", href);
    }
    element.addEventListener("click", (event) => event.preventDefault(), { once: true });
  }, value);
  await link.click();
}

const names = (traffic: AnalyticsTraffic) => traffic.events.map(({ event }) => event);

test("before consent and after decline the SDK stays unloaded across visits", async ({
  page,
  traffic,
}) => {
  await page.goto("/");
  await officeTab(page).click();
  await page.locator('[data-office-link="hero"]').click();
  await expect(page).toHaveURL(/\/office$/);
  await clickContact(page, '[data-office-track="office_email_click"]');
  await page.getByRole("button", { name: "Decline analytics" }).click();
  await clickContact(page, '[data-office-track="office_whatsapp_click"]');
  await page.reload();
  await expect(page.getByRole("button", { name: settings })).toBeVisible();
  await expect(page.getByRole("button", { name: "Allow analytics" })).toBeHidden();
  await page.goto("/");
  expect(traffic.requests).toEqual([]);
  expect(traffic.sdkChunks).toEqual([]);
  expect(await page.evaluate((key) => localStorage.getItem(key), consentKey)).toBe("declined");
  expect(await page.evaluate((key) => sessionStorage.getItem(key), sessionKey)).toBeNull();
});

test("consenting measures both funnels with a tab ID and only allowlisted outbound fields", async ({
  page,
  traffic,
  baseURL,
}) => {
  await page.goto("/?utm_source=query-canary#fragment-canary", {
    referer: new URL("/referrer-canary?query=private-canary", baseURL).href,
  });
  await page
    .locator("#brief-form textarea")
    .first()
    .evaluate((field) => {
      (field as HTMLTextAreaElement).value = "workflow-input-canary";
    });
  expect(traffic.requests).toEqual([]);
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect
    .poll(() => page.evaluate((key) => sessionStorage.getItem(key), sessionKey))
    .toBeTruthy();
  await expect.poll(() => names(traffic)).toEqual(["homepage_view"]);
  await officeTab(page).click();
  await expect.poll(() => names(traffic)).toEqual(["homepage_view", "office_promo_view"]);

  await page.locator('[data-office-link="hero"]').click();
  await expect
    .poll(() => names(traffic))
    .toEqual(["homepage_view", "office_promo_view", "office_promo_click", "office_detail_view"]);
  const isMonthlyPreview = (await page.locator(".office-monthly-preview").count()) > 0;
  if (!isMonthlyPreview) {
    await page.locator('[data-office-track="office_contact_start"]').click();
  }
  await clickContact(
    page,
    '[data-office-track="office_email_click"]',
    "mailto:destination-canary@example.test?body=message-canary"
  );
  await clickContact(
    page,
    '[data-office-track="office_whatsapp_click"]',
    "https://wa.me/0000000?text=whatsapp-canary"
  );
  await expect
    .poll(() => names(traffic))
    .toEqual([
      "homepage_view",
      "office_promo_view",
      "office_promo_click",
      "office_detail_view",
      ...(isMonthlyPreview ? [] : ["office_contact_start"]),
      "office_email_click",
      "office_whatsapp_click",
    ]);

  const session = traffic.events[0].properties.distinct_id;
  expect(session).toMatch(/^[a-f0-9-]{36}$/);
  expect(new Set(traffic.events.map((event) => event.properties.distinct_id)).size).toBe(1);
  for (const { properties } of traffic.events) {
    expect(
      Object.keys(properties).filter(
        (key) =>
          ![
            "token",
            "distinct_id",
            "$geoip_disable",
            "$process_person_profile",
            "locale",
            "placement",
            "offer",
          ].includes(key)
      )
    ).toEqual([]);
    expect(properties).toMatchObject({
      token,
      distinct_id: session,
      locale: "en",
      $geoip_disable: true,
      $process_person_profile: false,
    });
  }
  if (isMonthlyPreview) {
    for (const { properties } of traffic.events.slice(-2)) {
      expect(properties).toMatchObject({ placement: "hero", offer: "monthly" });
    }
  }
  expect(traffic.events[0].properties.placement).toBeUndefined();
  expect(traffic.events[1].properties.placement).toBe("hero");
  expect(traffic.events[3].properties.placement).toBe("page");
  expect(
    JSON.stringify({ events: traffic.events, urls: traffic.requests, referrers: traffic.referrers })
  ).not.toContain("canary");
  expect(await page.evaluate(() => document.cookie)).not.toContain("ph_");
});

// Record the address each account link would open without leaving the page.
async function recordAccountLinks(page: Page) {
  await page.evaluate(() => {
    const opened: string[] = [];
    Object.assign(window, { opened });
    window.addEventListener("click", (event) => {
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      if (link?.dataset.account) {
        event.preventDefault();
        opened.push(link.href);
      }
    });
  });
  return () => page.evaluate(() => Reflect.get(window, "opened") as string[]);
}

test("only a consented signup click hands the visit to the app", async ({ page, traffic }) => {
  await page.goto("/");
  const opened = await recordAccountLinks(page);
  const header = page.locator("header");
  const signup = header.locator('[data-account="signup"]');
  const signin = header.locator('[data-account="signin"]');
  const plain = "https://app.corely.one/auth/signup?src=header&lang=en";
  await signup.click();
  expect(await opened()).toEqual([plain]);
  expect(traffic.requests).toEqual([]);

  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect.poll(() => names(traffic)).toEqual(["homepage_view"]);
  const visit = traffic.events[0].properties.distinct_id;
  await signup.click();
  await expect.poll(() => names(traffic)).toEqual(["homepage_view", "signup_cta_click"]);
  expect(traffic.events[1].properties).toMatchObject({
    locale: "en",
    placement: "header",
    distinct_id: visit,
  });
  await expect(signup).toHaveAttribute("href", plain);
  await signin.click();
  expect(await opened()).toEqual([
    plain,
    `${plain}#visit=${visit}`,
    "https://app.corely.one/?src=header&lang=en",
  ]);

  await page.getByRole("button", { name: settings }).click();
  await page.getByRole("button", { name: "Decline analytics" }).click();
  await signup.click();
  expect((await opened()).at(-1)).toBe(plain);
  expect(names(traffic)).toEqual(["homepage_view", "signup_cta_click"]);
});

test("opening signup with the middle button hands the visit to the new tab", async ({
  page,
  context,
  traffic,
}) => {
  await context.route("https://app.corely.one/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>App</title>" })
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect.poll(() => names(traffic)).toEqual(["homepage_view"]);
  const opened = context.waitForEvent("page");
  await page.locator('header [data-account="signup"]').click({ button: "middle" });
  const app = await opened;
  await expect(app).toHaveURL(
    `https://app.corely.one/auth/signup?src=header&lang=en#visit=${traffic.events[0].properties.distinct_id}`
  );
  await expect.poll(() => names(traffic)).toEqual(["homepage_view", "signup_cta_click"]);
});

test("consenting again on the same page records a view for the new visit", async ({
  page,
  traffic,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect.poll(() => names(traffic)).toEqual(["homepage_view"]);
  await page.getByRole("button", { name: settings }).click();
  await page.getByRole("button", { name: "Decline analytics" }).click();
  await page.getByRole("button", { name: settings }).click();
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect.poll(() => names(traffic)).toEqual(["homepage_view", "homepage_view"]);
  await page.getByRole("button", { name: settings }).click();
  await page.getByRole("button", { name: "Decline analytics" }).click();
  // Both releases read their own key, so a rollback keeps the decline.
  for (const key of [consentKey, officeConsentKey]) {
    expect(await page.evaluate((name) => localStorage.getItem(name), key)).toBe("declined");
  }
  const [first, second] = traffic.events.map(({ properties }) => properties.distinct_id);
  expect(second).not.toBe(first);
});

test("a decline from a tab running the earlier release wins until analytics is allowed again", async ({
  page,
  context,
  traffic,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect.poll(() => names(traffic)).toEqual(["homepage_view"]);

  const earlierTab = await context.newPage();
  await earlierTab.goto("/robots.txt");
  await earlierTab.evaluate((key) => localStorage.setItem(key, "declined"), officeConsentKey);
  await expect
    .poll(() => page.evaluate((key) => sessionStorage.getItem(key), sessionKey))
    .toBeNull();
  // The carousel may have shown the promotion before the decline. Nothing may follow it.
  const beforeDecline = names(traffic);
  await officeTab(page).click();
  await page.reload();
  await expect(page.getByRole("button", { name: settings })).toBeVisible();
  await officeTab(page).click();
  await page.waitForTimeout(500);
  expect(names(traffic)).toEqual(beforeDecline);

  await page.getByRole("button", { name: settings }).click();
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect
    .poll(() => names(traffic).filter((name) => name === "homepage_view"))
    .toHaveLength(2);
});

for (const reload of [false, true]) {
  test(`an Office-only choice in an earlier tab never revives a withdrawn visit${reload ? " after a reload" : ""}`, async ({
    page,
    context,
    traffic,
  }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Allow analytics" }).click();
    await expect.poll(() => names(traffic)).toContain("homepage_view");
    if (reload) {
      // No tab of this release is open to see the choices being made.
      await page.goto("about:blank");
    }
    const sent = traffic.events.length;
    const earlierTab = await context.newPage();
    await earlierTab.goto("/robots.txt");
    await earlierTab.evaluate((key) => {
      localStorage.setItem(key, "declined");
      localStorage.setItem(key, "accepted");
    }, officeConsentKey);
    if (reload) {
      await page.goto("/");
    }
    const allow = page.getByRole("button", { name: "Allow analytics" });
    await expect(allow).toBeVisible();
    const signup = page.locator('header [data-account="signup"]');
    const opened = await recordAccountLinks(page);
    await signup.click();
    expect(await opened()).toEqual(["https://app.corely.one/auth/signup?src=header&lang=en"]);
    expect(traffic.events).toHaveLength(sent);

    await allow.click();
    await expect
      .poll(() => names(traffic).filter((name) => name === "homepage_view"))
      .toHaveLength(2);
  });
}

for (const [earlier, asked] of [
  ["accepted", true],
  ["declined", false],
] as const) {
  test(`an earlier Office-only choice of ${earlier} is ${asked ? "asked again" : "kept"}`, async ({
    page,
    traffic,
  }) => {
    await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [
      officeConsentKey,
      earlier,
    ] as const);
    await page.goto("/");
    await expect(page.getByRole("button", { name: settings })).toBeVisible();
    await expect(page.getByRole("button", { name: "Allow analytics" })).toBeVisible({
      visible: asked,
    });
    expect(traffic.requests).toEqual([]);
    expect(traffic.sdkChunks).toEqual([]);
  });
}

test("a hero view waits until the consented visitor can actually see the promotion", async ({
  page,
  traffic,
}) => {
  await page.goto("/");
  const hero = page.locator('[data-office-link="hero"]');
  await officeTab(page).click();
  await page.evaluate(() =>
    window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" })
  );
  await expect(hero).not.toBeInViewport();
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect
    .poll(() => page.evaluate((key) => sessionStorage.getItem(key), sessionKey))
    .toBeTruthy();
  await expect.poll(() => names(traffic)).toEqual(["homepage_view"]);
  await hero.scrollIntoViewIfNeeded();
  await expect.poll(() => names(traffic)).toEqual(["homepage_view", "office_promo_view"]);
  await page.evaluate(() =>
    window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" })
  );
  await expect(hero).not.toBeInViewport();
  await hero.scrollIntoViewIfNeeded();
  expect(names(traffic)).toEqual(["homepage_view", "office_promo_view"]);
});

test("direct Office visits wait until the page is in the foreground", async ({ page, traffic }) => {
  await page.addInitScript(() => {
    let visibility: DocumentVisibilityState = "hidden";
    Object.defineProperty(document, "visibilityState", { get: () => visibility });
    document.addEventListener("test-set-foreground", () => {
      visibility = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
    });
  });
  await page.goto("/office");
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect
    .poll(() => page.evaluate((key) => sessionStorage.getItem(key), sessionKey))
    .toBeTruthy();
  expect(traffic.events).toEqual([]);
  await page.evaluate(() => document.dispatchEvent(new Event("test-set-foreground")));
  await expect.poll(() => names(traffic)).toEqual(["office_detail_view"]);
});

test("withdrawing during the lazy import prevents initialization and discards early actions", async ({
  page,
  traffic,
}) => {
  let release: (() => void) | undefined;
  let pending = false;
  await page.route(
    chunk,
    async (route: Route) => {
      pending = true;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      await route.continue();
    },
    { times: 1 }
  );
  await page.goto("/office");
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect.poll(() => pending).toBe(true);
  await clickContact(page, '[data-office-track="office_email_click"]');
  await page.getByRole("button", { name: settings }).click();
  await page.getByRole("button", { name: "Decline analytics" }).click();
  const finished = page.waitForResponse((response) => chunk.test(response.url()));
  release?.();
  await finished;
  await clickContact(page, '[data-office-track="office_whatsapp_click"]');
  expect(traffic.requests).toEqual([]);
  expect(await page.evaluate((key) => sessionStorage.getItem(key), sessionKey)).toBeNull();
  await page.reload();
  await expect(page.getByRole("button", { name: settings })).toBeVisible();
  expect(traffic.requests).toEqual([]);
});

test("withdrawing across tabs clears analytics state across navigation and reloads", async ({
  page,
  context,
  traffic,
}) => {
  await page.goto("/office");
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect.poll(() => names(traffic)).toEqual(["office_detail_view"]);
  const firstId = traffic.events[0].properties.distinct_id;
  const other = await context.newPage();
  await other.goto("/office");
  await expect.poll(() => names(traffic)).toEqual(["office_detail_view", "office_detail_view"]);
  await page.evaluate(() => {
    localStorage.setItem("corely-keep-test-choice", "preserved");
    sessionStorage.setItem("corely-keep-test-draft", "preserved");
  });
  await other.getByRole("button", { name: settings }).click();
  await other.getByRole("button", { name: "Decline analytics" }).click();
  await expect
    .poll(() => page.evaluate((key) => sessionStorage.getItem(key), sessionKey))
    .toBeNull();
  await clickContact(page, '[data-office-track="office_email_click"]');
  await page.reload();
  await page.goto("/?lang=en");
  await officeTab(page).click();
  await page.locator('[data-office-link="hero"]').click();
  await clickContact(page, '[data-office-track="office_whatsapp_click"]');
  expect(names(traffic)).toEqual(["office_detail_view", "office_detail_view"]);
  expect(await page.evaluate(() => localStorage.getItem("corely-keep-test-choice"))).toBe(
    "preserved"
  );
  expect(await page.evaluate(() => sessionStorage.getItem("corely-keep-test-draft"))).toBe(
    "preserved"
  );
  await page.getByRole("button", { name: settings }).click();
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect.poll(() => traffic.events.length).toBe(3);
  expect(traffic.events[2].properties.distinct_id).not.toBe(firstId);
});

test("queued withdrawal and re-acceptance rotate the Office session", async ({ page, traffic }) => {
  await page.goto("/office");
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect.poll(() => names(traffic)).toEqual(["office_detail_view"]);
  const firstId = traffic.events[0].properties.distinct_id;

  await page.evaluate((key) => {
    // Both writes in the other tab have finished before this tab receives their events.
    for (const [oldValue, newValue] of [
      ["accepted", "declined"],
      ["declined", "accepted"],
    ]) {
      window.dispatchEvent(
        new StorageEvent("storage", { key, oldValue, newValue, storageArea: localStorage })
      );
    }
  }, consentKey);
  const sessionId = () => page.evaluate((key) => sessionStorage.getItem(key), sessionKey);
  await expect.poll(sessionId).not.toBe(firstId);
  await expect.poll(sessionId).toBeTruthy();
  await clickContact(page, '[data-office-track="office_email_click"]');
  await expect
    .poll(() => names(traffic))
    .toEqual(["office_detail_view", "office_detail_view", "office_email_click"]);
  expect(traffic.events[1].properties.distinct_id).toBe(await sessionId());
  expect(traffic.events[2].properties.distinct_id).toBe(await sessionId());
});

test("blocked ingestion does not retry and Office contact options remain usable", async ({
  page,
  traffic,
}) => {
  await page.clock.install();
  traffic.blocked = true;
  await page.goto("/office");
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await expect.poll(() => names(traffic)).toEqual(["office_detail_view"]);
  const contact = page.locator('[data-office-track="office_contact_start"]');
  const contactEvent = (await contact.count()) ? "office_contact_start" : "office_email_click";
  if (contactEvent === "office_contact_start") {
    await contact.click();
    await expect(page).toHaveURL(/#contact$/);
  } else {
    await clickContact(page, '[data-office-track="office_email_click"]');
  }
  await expect.poll(() => names(traffic)).toEqual(["office_detail_view", contactEvent]);
  await page.getByRole("button", { name: settings }).click();
  await page.getByRole("button", { name: "Decline analytics" }).click();
  await page.clock.fastForward(30_000);
  expect(names(traffic)).toEqual(["office_detail_view", contactEvent]);
  await expect(page.getByRole("link", { name: /WhatsApp/ }).first()).toBeVisible();
});

test("missing project key and pages without Office placement do not load the SDK", async ({
  page,
  traffic,
}) => {
  const offURL = process.env.LANDING_ANALYTICS_OFF_URL || "http://127.0.0.1:4181";
  await page.goto(offURL + "/office");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator(".analytics-preferences")).toHaveCount(0);
  await clickContact(page, '[data-office-track="office_email_click"]');
  await page.goto("/privacy");
  await page.getByRole("button", { name: settings }).click();
  await page.getByRole("button", { name: "Allow analytics" }).click();
  await page.goto("/vi/so-tay");
  await expect(page.getByRole("button", { name: "Cài đặt phân tích" })).toBeVisible();
  expect(traffic.requests).toEqual([]);
  expect(traffic.sdkChunks).toEqual([]);
});

const privacyJourneys = [
  {
    locale: "en",
    office: "/office",
    link: "Privacy",
    notice: "Optional website analytics",
    preferencesLabel: "Analytics preferences",
    decline: "Decline analytics",
  },
  {
    locale: "de",
    office: "/de/corely-office",
    link: "Privatsphäre",
    notice: "Optionale Webanalyse",
    preferencesLabel: "Analytics-Einstellungen",
    decline: "Analyse ablehnen",
  },
  {
    locale: "vi",
    office: "/vi/corely-office",
    link: "Quyền riêng tư",
    notice: "Phân tích trang web tùy chọn",
    preferencesLabel: "Cài đặt phân tích",
    decline: "Từ chối phân tích",
  },
] as const;

for (const { locale, office, link, notice, preferencesLabel, decline } of privacyJourneys) {
  test(`${locale} visitors can read the analytics privacy details before deciding`, async ({
    page,
    traffic,
  }) => {
    if (locale === "vi") {
      await page.setViewportSize({ width: 390, height: 844 });
    }
    await page.goto(office);
    const preferences = page.locator(".analytics-preferences");
    const privacyLink = preferences.getByRole("link", { name: link, exact: true });
    await expect(privacyLink).toBeVisible();
    await privacyLink.press("Enter");
    const search = locale === "en" ? "" : `?lang=${locale}`;
    await expect(page).toHaveURL(new URL(`/privacy${search}#office-analytics`, page.url()).href);
    await expect(page.getByRole("heading", { name: notice })).toBeFocused();
    const reopen = page.locator("footer").getByRole("button", { name: preferencesLabel });
    await expect(reopen).toHaveAttribute("aria-expanded", "false");
    if (locale === "vi") {
      await capture(page, "posthog-privacy-vi-phone.jpg");
    }
    await reopen.press("Enter");
    await expect(preferences.getByRole("button", { name: decline })).toBeVisible();
    expect(await page.evaluate((key) => localStorage.getItem(key), consentKey)).toBeNull();
    expect(traffic.sdkChunks).toEqual([]);
    expect(traffic.requests).toEqual([]);
  });
}

test("analytics preferences follow client-side privacy navigation and browser back", async ({
  page,
  traffic,
}) => {
  await page.goto("/privacy?lang=vi");
  const preferences = page.locator(".analytics-preferences");
  const vietnamese = page.locator("footer").getByRole("button", { name: "Cài đặt phân tích" });
  await expect(vietnamese).toBeVisible();
  await page.getByRole("contentinfo").getByRole("link", { name: "Privacy" }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await page.locator("footer").getByRole("button", { name: settings }).click();
  await expect(preferences.getByRole("link", { name: "Privacy" })).toHaveAttribute(
    "href",
    "/privacy#office-analytics"
  );
  await page.goBack();
  await expect(preferences.getByRole("link", { name: "Quyền riêng tư" })).toHaveAttribute(
    "href",
    "/privacy?lang=vi#office-analytics"
  );
  expect(traffic.requests).toEqual([]);
  expect(traffic.sdkChunks).toEqual([]);
});

test("localized preference controls work with keyboard and fit a narrow viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/vi/corely-office");
  if (await page.locator(".office-monthly-preview").count()) {
    for (const button of await page.locator(".office-hero .btn").all()) {
      await expect(button).toBeInViewport();
      await button.click({ trial: true });
    }
    await expect(page.locator(".office-consent .analytics-choices")).toBeVisible();
  }
  const decline = page.getByRole("button", { name: "Từ chối phân tích" });
  const allow = page.getByRole("button", { name: "Cho phép phân tích" });
  await expect(decline).toBeVisible();
  await expect(allow).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await capture(page, "posthog-office-vi-phone.jpg");
  await page.evaluate(() =>
    window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" })
  );
  await clickContact(page, 'footer [data-office-track="office_whatsapp_click"]');
  await expect(decline).toBeVisible();
  await decline.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".analytics-preferences")).toBeHidden();
  await page.locator("footer").getByRole("button", { name: "Cài đặt phân tích" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Phân tích tùy chọn" })).toBeFocused();
  await expect(decline).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Cài đặt phân tích" })).toBeFocused();
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/?lang=de");
  await page.getByRole("button", { name: "Analytics-Einstellungen" }).click();
  await expect(page.getByRole("button", { name: "Analyse erlauben" })).toBeVisible();
  await capture(page, "posthog-home-de-desktop.jpg");
});

for (const [path, label] of [
  ["/?lang=en", settings],
  ["/office", settings],
  ["/vi/so-tay", "Cài đặt phân tích"],
  ["/crm", settings],
] as const) {
  for (const width of [390, 1440]) {
    test(`${path} keeps the choice in the footer and nothing floating at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(path);
      const dock = page.locator(".analytics-preferences");
      const reopen = page.locator("footer").getByRole("button", { name: label });
      if (path !== "/crm") {
        await dock.locator('[data-choice="accepted"]').click();
        expect(await page.evaluate(() => window.scrollY)).toBeLessThan(844);
      }
      await expect(dock).toBeHidden();
      await expect(reopen).not.toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);

      await reopen.click();
      await expect(dock).toBeInViewport({ ratio: 1 });
      await capture(page, `footer-open${path.replace(/\W+/g, "-")}-${width}.jpg`);
      await dock.locator('[data-choice="declined"]').click();
      await expect(dock).toBeHidden();
      await expect(reopen).toBeFocused();
      await capture(page, `footer-closed${path.replace(/\W+/g, "-")}-${width}.jpg`);
      expect(await page.evaluate((key) => localStorage.getItem(key), consentKey)).toBe("declined");
    });
  }
}

async function capture(page: Page, filename: string) {
  const directory = process.env.LANDING_POSTHOG_SCREENSHOTS_DIR;
  if (directory) {
    mkdirSync(directory, { recursive: true });
    await page.screenshot({ path: path.join(directory, filename), quality: 85 });
  }
}
