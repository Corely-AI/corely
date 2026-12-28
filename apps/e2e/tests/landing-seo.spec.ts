import { expect, test } from "@playwright/test";

const origin = "https://corely.one";

const reactPages = [
  { path: "/crm", heading: /Customer context/, index: true },
  { path: "/coaching", heading: /Paid, signed and prepared/, index: true },
  { path: "/company", heading: /Company workflows/, index: true },
  { path: "/freelancer", heading: /Freelance finance/, index: true },
  { path: "/developers", heading: /Extend Corely/, index: true },
  { path: "/privacy", heading: "Privacy Policy", index: false },
  { path: "/terms", heading: "Terms of Service", index: false },
];

for (const { path, heading, index } of reactPages) {
  test(`${path} renders its canonical and indexing intent`, async ({ page }) => {
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
    await expect(page.locator("main p").first()).toBeVisible();
    await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute("href", origin + path);
    await expect(page.locator('head meta[name="robots"]')).toHaveAttribute(
      "content",
      index ? "index, follow" : "noindex, nofollow"
    );
  });

  test(`${path} is complete without JavaScript and hydrates without errors`, async ({
    page,
    browser,
    baseURL,
  }) => {
    const plain = await browser.newPage({ baseURL, javaScriptEnabled: false });
    try {
      await plain.goto(path);
      await expect(plain.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
      await expect(plain.locator("h1")).toHaveCount(1);
      await expect(plain.locator('head link[rel="canonical"]')).toHaveAttribute(
        "href",
        origin + path
      );
    } finally {
      await plain.close();
    }

    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    // React reports a mismatch between the HTML and the first render as a page error.
    for (const url of [path, `${path}?lang=de`]) {
      await page.goto(url);
      await expect(page.locator("h1")).toHaveCount(1);
      await page.getByRole("link", { name: "Terms", exact: true }).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Terms of Service");
    }
    expect(errors).toEqual([]);
  });
}

test("the coaching and privacy pages switch from the English HTML to the requested language", async ({
  page,
}) => {
  await page.goto("/coaching?lang=de");
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  await expect(page.getByRole("combobox")).toHaveValue("de");
  await page.goto("/privacy?lang=vi#office-analytics");
  const notice = page.locator("#office-analytics");
  await expect(notice.locator("..")).toHaveAttribute("lang", "vi");
  await expect(notice).toBeFocused();
  await expect(notice).toBeInViewport();
});

test("a direct link to a section keeps its place when React takes over", async ({ page }) => {
  await page.goto("/crm#pipelines");
  await page.getByRole("button", { name: "Toggle menu", includeHidden: true }).waitFor({
    state: "attached",
  });
  await page.waitForLoadState("networkidle");
  await expect(page.locator("#pipeline-title")).toBeInViewport();
  await page
    .getByRole("navigation", { name: "Primary navigation" })
    .getByRole("link", { name: "Company", exact: true })
    .click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

test("unknown URLs return a readable 404 page", async ({ request, page }) => {
  for (const path of [
    "/this-page-does-not-exist",
    "/llms.txt",
    "/.well-known/ard.json",
    "/BingSiteAuth.xml",
    "/feed.xml",
    "/de",
    "/secondary-pages.html",
    "/guides/unknown",
    "/blog/a/b",
  ]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(404);
    expect(await response.text(), path).toContain('name="robots" content="noindex, nofollow"');
  }
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // Paths are case-sensitive on the server, so React must not show a page for them either.
  for (const path of ["/CRM", "/Blog", "/this-page-does-not-exist"]) {
    const response = await page.goto(path, { waitUntil: "networkidle" });
    expect(response?.status(), path).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("This page does not exist.");
  }
  await page.getByRole("link", { name: "Back to home" }).click();
  await expect(page).toHaveURL(/\/$/);
  expect(errors).toEqual([]);
});

test("aliases redirect once to the clean URL and keep the query", async ({ request }) => {
  for (const [alias, destination] of [
    ["/index.html?lang=de", "/?lang=de"],
    ...[...reactPages.map(({ path }) => path), "/blog", "/office"].flatMap((path) => [
      [`${path}/?a=1`, `${path}?a=1`],
      [`${path}.html`, path],
    ]),
    ["/blog/a-post/", "/blog/a-post"],
  ]) {
    const response = await request.get(alias, { maxRedirects: 0 });
    expect(response.status(), alias).toBe(308);
    expect(response.headers().location, alias).toBe(destination);
    expect((await request.get(destination, { maxRedirects: 0 })).status(), destination).toBe(
      destination === "/blog/a-post" ? 404 : 200
    );
  }
});

for (const cms of [
  {
    state: "unavailable",
    response: { status: 404, json: { code: "Public:NotPublished" } },
    message: "The blog is unavailable right now.",
  },
  {
    state: "empty",
    response: {
      status: 200,
      json: { items: [], pageInfo: { page: 1, pageSize: 20, total: 0, hasNextPage: false } },
    },
    message: "No posts on this page.",
  },
]) {
  test(`an ${cms.state} CMS blog stays noindex`, async ({ page }) => {
    await page.route("**/public/cms/posts?*", (route) => route.fulfill(cms.response));
    await page.goto("/crm");
    await page.getByRole("navigation").getByRole("link", { name: "Blog", exact: true }).click();
    await expect(page.getByText(cms.message, { exact: true })).toBeVisible();
    await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute(
      "href",
      origin + "/blog"
    );
    await expect(page.locator('head meta[name="robots"]')).toHaveAttribute(
      "content",
      "noindex, nofollow"
    );
  });
}

test("Office stays Vietnamese even with a German preference and tracking query", async ({
  page,
}) => {
  await page.goto("/?lang=de");
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute("href", origin + "/");

  const response = await page.goto("/vi/corely-office?lang=en&utm_source=seo-check");
  expect(response?.status()).toBe(200);
  expect(response?.headers()["x-robots-tag"] ?? "").not.toMatch(/\b(noindex|none)\b/i);
  await expect(page.locator("html")).toHaveAttribute("lang", "vi");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Hỗ trợ giấy tờ hàng tháng cho chủ tiệm tại Đức"
  );
  await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute(
    "href",
    origin + "/vi/corely-office"
  );
});

test("sitemap and robots are HTTP files, and the sitemap excludes unpublished and noindex routes", async ({
  request,
}) => {
  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.status()).toBe(200);
  expect(sitemap.headers()["content-type"]).toMatch(/^(?:application|text)\/xml\b/);
  const xml = await sitemap.text();
  expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
  expect(xml).toContain(`<loc>${origin}/vi/so-tay</loc>`);
  expect(xml).toContain(`<loc>${origin}/blog</loc>`);
  for (const path of ["/privacy", "/terms"]) {
    expect(xml, path).not.toContain(`<loc>${origin}${path}</loc>`);
  }

  const robots = await request.get("/robots.txt");
  expect(robots.status()).toBe(200);
  expect(robots.headers()["content-type"]).toMatch(/^text\/plain\b/);
  expect(await robots.text()).toContain(`Sitemap: ${origin}/sitemap.xml`);

  for (const path of ["/", "/office", "/vi/corely-office", "/de/corely-office"]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    expect(response.headers()["x-robots-tag"] ?? "", path).not.toMatch(/\b(noindex|none)\b/i);
  }
});
