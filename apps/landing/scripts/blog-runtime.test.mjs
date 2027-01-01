import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import test from "node:test";
import { JSDOM } from "jsdom";
import blog from "../api/blog.mjs";

test("the built blog serves published HTML, crawlable links, and a current sitemap", async (t) => {
  const post = {
    id: "post-a",
    tenantId: "test-tenant",
    workspaceId: "test-workspace",
    slug: "fixture-article",
    title: "Synthetic Vietnamese article",
    excerpt: "An example published article.",
    coverImageFileId: "public-cover",
    tags: ["so-tay-chu-tiem-vi"],
    publishedAt: "2026-12-01T10:00:00.000Z",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-02T10:00:00.000Z",
  };
  let published = true;
  let unavailable = false;
  const actualFetch = globalThis.fetch;
  const timeout = t.mock.method(AbortSignal, "timeout");
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    const path = url.pathname.replace(/^\/w\/[^/]+/, "");
    assert.ok(path.startsWith("/public/cms/"), "runtime only requests the public CMS");
    if (unavailable) {
      return Response.json({ code: "Unavailable" }, { status: 503 });
    }
    if (path === "/public/cms/posts") {
      const page = Number(url.searchParams.get("page"));
      const hasNextPage = published && page === 1;
      const items = published
        ? [{ ...post, status: "PUBLISHED", slug: page === 2 ? "fixture-older" : post.slug }]
        : [];
      return Response.json({
        items,
        pageInfo: { page, pageSize: 1, total: published ? 2 : 0, hasNextPage },
      });
    }
    if (published && path === "/public/cms/posts/fixture-article") {
      return Response.json({
        post: {
          ...post,
          contentText: "Public article body.",
          contentHtml:
            '<h1>Secondary heading</h1><p>Public article body.</p><img src="/public/documents/files/example">',
        },
      });
    }
    return Response.json({ code: "NotFound" }, { status: 404 });
  });
  const server = createServer(blog);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const get = (path) => actualFetch(`http://127.0.0.1:${server.address().port}${path}`);

  const index = await get("/blog");
  assert.equal(index.status, 200);
  const indexDocument = new JSDOM(await index.text()).window.document;
  assert.ok(indexDocument.querySelector('a[href="/blog/fixture-article"]'));
  assert.ok(indexDocument.querySelector('a[href="/blog?page=2"]'));
  assert.ok(indexDocument.querySelector('script[type="module"][src^="/landing-assets/"]'));
  const older = await get("/blog?page=2");
  assert.match(await older.text(), /href="\/blog\/fixture-older"/);

  const article = await get("/api/blog?__kind=post&__segment=fixture-article");
  assert.equal(article.status, 200);
  const document = new JSDOM(await article.text()).window.document;
  assert.equal(document.documentElement.lang, "vi");
  assert.equal(document.querySelectorAll("h1").length, 1);
  assert.ok(document.querySelector('article a[href="/vi/so-tay"]'));
  assert.match(document.body.textContent, /Public article body/);
  assert.match(
    document.querySelector("article img").src,
    /^https:\/\/[^/]+\/public\/documents\/files\/example$/
  );
  assert.equal(
    document.querySelector('link[rel="canonical"]').href,
    "https://corely.one/blog/fixture-article"
  );
  assert.match(document.querySelector('meta[property="og:image"]').content, /^https:\/\//);
  assert.equal(
    JSON.parse(document.querySelector("#jsonld-blog-post").textContent)["@type"],
    "BlogPosting"
  );
  assert.equal((await get("/blog/unknown")).status, 404);

  const sitemap = await get("/sitemap.xml");
  assert.equal(sitemap.status, 200);
  const xml = await sitemap.text();
  assert.match(xml, /\/blog\/fixture-article<\/loc><lastmod>2026-12-02/);
  assert.match(xml, /\/blog\/fixture-older<\/loc>/);

  const { functions } = JSON.parse(
    readFileSync(new URL("../vercel.json", import.meta.url), "utf8")
  );
  const limits = timeout.mock.calls.map((call) => call.arguments[0]);
  assert.equal(limits.length, 5, "each response has one deadline for all of its CMS requests");
  for (const limit of limits) {
    assert.ok(limit > 20_000, "the deadline covers an API cold start");
    assert.ok(limit < functions["api/blog.mjs"].maxDuration * 1000, "the function outlives it");
  }

  published = false;
  assert.equal((await get("/blog/fixture-article")).status, 404);
  assert.doesNotMatch(await (await get("/sitemap.xml")).text(), /fixture-article/);

  unavailable = true;
  const failed = await get("/blog/fixture-article");
  assert.equal(failed.status, 503);
  assert.equal(failed.headers.get("cache-control"), "no-store");
});
