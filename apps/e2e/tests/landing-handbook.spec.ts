import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const handbookPath = "/vi/so-tay";
const cmsPosts = "**/w/ha-corely/public/cms/posts?*";
const commonPost = {
  tenantId: "test-tenant",
  workspaceId: "test-workspace",
  status: "PUBLISHED",
  publishedAt: "2026-12-10T12:00:00.000Z",
  createdAt: "2026-12-10T12:00:00.000Z",
  updatedAt: "2026-12-10T12:00:00.000Z",
};

test("serves crawlable Vietnamese content and links without JavaScript", async ({
  browser,
  baseURL,
}) => {
  const page = await browser.newPage({ baseURL, javaScriptEnabled: false });
  try {
    await page.goto(handbookPath);
    await expect(page.locator("html")).toHaveAttribute("lang", "vi");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      "https://corely.one/vi/so-tay"
    );
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sổ tay chủ tiệm tại Đức");
    await expect(page.getByRole("link", { name: /Mở danh bạ chính thức/ })).toHaveAttribute(
      "href",
      "https://steuerberaterverzeichnis.berufs-org.de/?lang=de"
    );
    await expect(
      page.getByRole("heading", { name: "Checklist chứng từ hàng tháng" })
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: /Lương tối thiểu 14,60/ })).toBeVisible();
    await expect(page.locator("#intro-letter")).toHaveValue(/Nehmen Sie derzeit neue Mandate an/);
    const schema = JSON.parse(
      (await page.locator('script[type="application/ld+json"]').textContent()) || "{}"
    );
    expect(schema["@graph"].map((item: { "@type": string }) => item["@type"])).toEqual([
      "CollectionPage",
      "BreadcrumbList",
    ]);
    const sitemap = await page.request.get("/sitemap.xml");
    expect(await sitemap.text()).toContain("<loc>https://corely.one/vi/so-tay</loc>");
    const share = await page.request.get("/handbook/so-tay-chu-tiem.png");
    expect(share.ok()).toBe(true);
    expect(share.headers()["content-type"]).toMatch(/^image\/png/);

    for (const route of ["/", "/vi/corely-office"]) {
      await page.goto(route);
      await expect(page.getByRole("link", { name: "Sổ tay chủ tiệm tại Đức" })).toHaveAttribute(
        "href",
        handbookPath
      );
    }
  } finally {
    await page.close();
  }
});

test("compares whole-year quotes and rejects an incomplete number", async ({ page }) => {
  await page.route(cmsPosts, (route) => route.abort());
  await page.goto(handbookPath);
  await page.getByRole("link", { name: "So sánh báo giá", exact: true }).click();
  const result = page.locator("#quote-result");
  await expect(result).toHaveText("Bên B thấp hơn 570 € mỗi năm.");
  const quoteB = page.getByRole("spinbutton", { name: "Phí cố định mỗi tháng bên B" });
  await quoteB.fill("112.50");
  await expect(result).toHaveText("Hai bên có cùng tổng chi phí mỗi năm.");
  await quoteB.fill("112.51");
  await expect(result).toHaveText("Bên A thấp hơn 0,12 € mỗi năm.");
  await quoteB.fill("");
  await expect(result).toContainText("Nhập số không âm");
  await page.getByRole("button", { name: "Đặt lại ví dụ" }).click();
  await expect(result).toHaveText("Bên B thấp hơn 570 € mỗi năm.");
});

test("defaults to the Berlin month and keeps checklist progress per month after refresh", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-12-31T23:30:00Z"));
  await page.route(cmsPosts, (route) => route.abort());
  await page.goto(handbookPath + "#chung-tu");
  const month = page.getByRole("combobox", { name: "Kỳ chứng từ" });
  const firstItem = page.getByRole("checkbox", { name: /Xác nhận kỳ/ });
  await expect(month).toHaveValue("2027-01");
  await firstItem.check();
  await expect(page.locator("#month-progress")).toHaveText("1/6 việc đã xong");
  await month.selectOption("2026-12");
  await expect(firstItem).not.toBeChecked();
  await page.getByRole("checkbox", { name: /Đối chiếu hóa đơn/ }).check();
  await page.reload();
  await expect(firstItem).toBeChecked();
  await month.selectOption("2026-12");
  await expect(firstItem).not.toBeChecked();
  await expect(page.getByRole("checkbox", { name: /Đối chiếu hóa đơn/ })).toBeChecked();
});

test("exposes the German templates and supports copying with a keyboard", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.route(cmsPosts, (route) => route.abort());
  await page.goto(handbookPath + "#mau-thu");
  const copy = page.getByRole("button", { name: "Sao chép thư bàn giao" });
  await copy.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#mau-ban-giao [role=status]")).toHaveText("Đã sao chép mẫu thư.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "Könnten Sie den Eingang bestätigen"
  );
});

test("filters and pages the CMS safely, then opens the Vietnamese article permalink", async ({
  page,
}) => {
  const slug = "kiem-tra-chung-tu";
  const article = {
    ...commonPost,
    id: "handbook-test",
    slug,
    tags: ["so-tay-chu-tiem-vi"],
    title: "Kiểm tra chứng từ trước khi gửi",
    excerpt: "<b>Kiểm tra hóa đơn và biên lai</b>",
  };
  await page.route(cmsPosts, async (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get("tag")).toBe("so-tay-chu-tiem-vi");
    const pageNumber = Number(params.get("page"));
    const items =
      pageNumber === 1
        ? [
            {
              ...commonPost,
              id: "other",
              slug: "unrelated",
              title: "Unrelated Corely update",
              tags: [],
            },
          ]
        : [article];
    await route.fulfill({
      json: {
        items,
        pageInfo: { page: pageNumber, pageSize: 50, total: 51, hasNextPage: pageNumber === 1 },
      },
    });
  });
  await page.route(`**/public/cms/posts/${slug}`, (route) =>
    route.fulfill({
      json: {
        post: {
          ...article,
          contentHtml: "<p>So sánh với danh sách của văn phòng.</p>",
          contentText: "So sánh với danh sách của văn phòng.",
        },
      },
    })
  );

  await page.goto(handbookPath + "#tin");
  const link = page.getByRole("link", { name: /Kiểm tra chứng từ trước khi gửi/ });
  await expect(link).toHaveAttribute("href", "/blog/" + slug);
  await expect(link).toContainText("<b>Kiểm tra hóa đơn và biên lai</b>");
  await expect(page.getByText("Unrelated Corely update")).toHaveCount(0);
  await link.click();
  const heading = page.getByRole("heading", { level: 1, name: article.title });
  await expect(heading).toBeVisible();
  await expect(page.locator("article")).toHaveAttribute("lang", "vi");
  await expect(page.getByRole("link", { name: /Sổ tay chủ tiệm tại Đức/ })).toHaveAttribute(
    "href",
    handbookPath
  );
});

test("renders loading, recoverable failure and empty CMS states", async ({ page }) => {
  let allowFirstResponse = () => {};
  const waitForLoadingAssertion = new Promise<void>((resolve) => {
    allowFirstResponse = resolve;
  });
  let attempts = 0;
  await page.route(cmsPosts, async (route) => {
    attempts++;
    if (attempts === 1) {
      await waitForLoadingAssertion;
      await route.fulfill({ status: 404, json: { code: "Public:NotPublished" } });
    } else {
      await route.fulfill({
        json: { items: [], pageInfo: { page: 1, pageSize: 50, total: 0, hasNextPage: false } },
      });
    }
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(handbookPath + "#tin", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#handbook-feed-status")).toHaveText("Đang tải bài viết…");
  await expect(page.locator("#handbook-feed-skeleton .handbook-feed-card").first()).toHaveCSS(
    "animation-name",
    "none"
  );
  allowFirstResponse();
  await expect(page.locator("#handbook-feed-status")).toHaveText(
    "Chưa tải được bài viết từ Corely."
  );
  await page.getByRole("button", { name: "Thử lại" }).click();
  await expect(page.locator("#handbook-feed-status")).toHaveText("Chưa có bài mới trong sổ tay.");
  await expect(page.locator("#handbook-feed-skeleton")).toBeHidden();
});

test("fits within narrow screens and has no automated accessibility violations", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.route(cmsPosts, (route) => route.abort());
  await page.goto(handbookPath);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(accessibility.violations).toEqual([]);
});
