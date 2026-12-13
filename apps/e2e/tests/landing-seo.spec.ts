import { expect, test } from "@playwright/test";

const origin = "https://corely.one";

for (const { path, heading, index } of [
  { path: "/crm", heading: /Customer context/, index: true },
  { path: "/company", heading: /Company workflows/, index: true },
  { path: "/freelancer", heading: /Freelance finance/, index: true },
  { path: "/developers", heading: /Extend Corely/, index: true },
  { path: "/privacy", heading: "Privacy Policy", index: false },
  { path: "/terms", heading: "Terms of Service", index: false },
]) {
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
}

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
    await page.goto("/blog");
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
  for (const path of ["/privacy", "/terms", "/blog", "/vi/so-tay"]) {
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
