import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";

const origin = "https://corely.one";
const sitemapUrl = origin + "/sitemap.xml";
const sitemapNamespace = "http://www.sitemaps.org/schemas/sitemap/0.9";
const officeRoutes = {
  vi: "/vi/corely-office",
  de: "/de/corely-office",
  en: "/office",
};
const sitemapPaths = [
  "/",
  "/freelancer",
  "/company",
  "/crm",
  "/coaching",
  "/de/coaching",
  "/vi/coaching",
  "/blog",
  ...Object.values(officeRoutes),
  "/vi/so-tay",
  "/developers",
];
const reactPaths = [
  "/crm",
  "/coaching",
  "/freelancer",
  "/company",
  "/developers",
  "/privacy",
  "/terms",
];
const noIndexPaths = ["/privacy", "/terms"];
const staticPages = [
  { path: "/", file: "index.html", locale: "en" },
  ...Object.entries(officeRoutes).map(([locale, path]) => ({
    path,
    file: path.slice(1) + ".html",
    locale,
    office: true,
  })),
  { path: "/vi/so-tay", file: "vi/so-tay.html", locale: "vi" },
  { path: "/de/coaching", file: "de/coaching.html", locale: "de", react: true },
  { path: "/vi/coaching", file: "vi/coaching.html", locale: "vi", react: true },
  ...reactPaths.map((path) => ({
    path,
    file: path.slice(1) + ".html",
    locale: "en",
    react: true,
    noIndex: noIndexPaths.includes(path),
  })),
];
const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
const baseSitemap = readFileSync(new URL("../assets/sitemap.xml", import.meta.url), "utf8");
const officeAlternates = Object.entries({ ...officeRoutes, "x-default": officeRoutes.en })
  .map(([locale, path]) => [locale, origin + path])
  .sort();

function readBuild(file) {
  try {
    return readFileSync(new URL("../dist/" + file, import.meta.url), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new Error(
        `Missing dist/${file}. Run pnpm --filter @corely/landing build before check:seo.`,
        { cause: error }
      );
    }
    throw error;
  }
}

function checkSitemap(source) {
  const { document } = new JSDOM(source, { contentType: "application/xml" }).window;
  const root = document.documentElement;
  assert.equal(root.localName, "urlset", "/sitemap.xml root element");
  assert.equal(root.namespaceURI, sitemapNamespace, "/sitemap.xml namespace");
  const expected = new Set(sitemapPaths.map((path) => origin + path));
  const seen = new Set();
  for (const entry of root.children) {
    assert.equal(entry.localName, "url", "/sitemap.xml must contain URL entries");
    const locations = [...entry.children].filter(
      (child) => child.localName === "loc" && child.namespaceURI === sitemapNamespace
    );
    assert.equal(locations.length, 1, `/sitemap.xml expected one loc in ${entry.outerHTML}`);
    const url = locations[0].textContent.trim();
    assert.ok(!seen.has(url), `/sitemap.xml expected one occurrence of ${url}, found a duplicate`);
    assert.ok(expected.has(url), `/sitemap.xml expected an approved canonical URL, found ${url}`);
    seen.add(url);
  }
  for (const url of expected) {
    assert.ok(seen.has(url), `/sitemap.xml expected ${url}, found no entry`);
  }
}

function metaValues(document, name) {
  return [...document.querySelectorAll(`head meta[name="${name}" i]`)].map((meta) =>
    meta.getAttribute("content")
  );
}

function checkNoIndexConflict(document, path) {
  for (const name of ["robots", "googlebot"]) {
    const directives = metaValues(document, name).join(", ");
    assert.doesNotMatch(
      directives,
      /\b(noindex|none)\b/i,
      `${path} expected indexable HTML (${name})`
    );
  }
}

function checkMetadataAndCanonical(document, { path, noIndex }) {
  assert.equal(document.querySelectorAll("head title").length, 1, `${path} expected one title`);
  assert.ok(document.title.trim(), `${path} title is empty`);
  const descriptions = metaValues(document, "description");
  assert.equal(descriptions.length, 1, `${path} expected one meta description`);
  assert.ok(descriptions[0]?.trim(), `${path} meta description is empty`);
  const canonicals = [...document.querySelectorAll('head link[rel~="canonical" i]')].map((link) =>
    link.getAttribute("href")
  );
  assert.deepEqual(canonicals, [origin + path], `${path} expected one absolute self-canonical`);
  if (noIndex) {
    assert.deepEqual(metaValues(document, "robots"), ["noindex, nofollow"], `${path} robots`);
  } else {
    checkNoIndexConflict(document, path);
  }
}

function propertyValues(document, property) {
  return [...document.querySelectorAll(`head meta[property="${property}"]`)].map((meta) =>
    meta.getAttribute("content")
  );
}

function checkShareTags(document, path) {
  for (const [values, prefix] of [
    [propertyValues, "og"],
    [metaValues, "twitter"],
  ]) {
    assert.deepEqual(values(document, `${prefix}:title`), [document.title], `${path} ${prefix}`);
    assert.deepEqual(
      values(document, `${prefix}:description`),
      metaValues(document, "description"),
      `${path} ${prefix}:description`
    );
    const images = values(document, `${prefix}:image`);
    assert.equal(images.length, 1, `${path} expected one ${prefix}:image`);
    assert.ok(images[0].startsWith(origin + "/"), `${path} expected an absolute ${prefix}:image`);
    readBuild(images[0].slice(origin.length + 1));
  }
}

function checkStaticPage(html, page) {
  const { path, locale, office, react } = page;
  const { document } = new JSDOM(html).window;
  assert.equal(document.documentElement.lang, locale, `${path} HTML language`);
  checkMetadataAndCanonical(document, page);
  if (react) {
    checkShareTags(document, path);
    assert.deepEqual(propertyValues(document, "og:url"), [origin + path], `${path} og:url`);
  }

  const headings = [...document.querySelectorAll("body h1")];
  assert.equal(headings.length, 1, `${path} expected one h1`);
  assert.ok(headings[0].textContent.trim(), `${path} h1 is empty`);
  const paragraphs = [...document.querySelectorAll("main p")]
    .filter((paragraph) => !paragraph.closest('[hidden], [aria-hidden="true"], dialog'))
    .map((paragraph) => paragraph.textContent.trim())
    .join(" ");
  assert.ok(
    paragraphs.length >= 200,
    `${path} expected substantial content in the HTTP response, found ${paragraphs.length} characters`
  );

  if (office) {
    const alternates = [...document.querySelectorAll('head link[rel~="alternate"][hreflang]')]
      .map((link) => [link.getAttribute("hreflang"), link.getAttribute("href")])
      .sort();
    assert.deepEqual(alternates, officeAlternates, `${path} expected reciprocal Office hreflang`);
    for (const [language, destination] of Object.entries(officeRoutes)) {
      const selector = `a[href="${destination}"][hreflang="${language}"]`;
      assert.ok(
        document.querySelector(selector),
        `${path} missing a language link to ${destination}`
      );
    }
  }
  if (path === "/") {
    assert.ok(
      document.querySelector('main a[data-office-link][href="/office"]'),
      "/ expected a crawlable Office link in the homepage content"
    );
  }
}

test("base sitemap contains only the approved canonical landing URLs", () => {
  checkSitemap(baseSitemap);
});

test("built robots.txt leaves landing pages and assets crawlable and advertises the canonical sitemap", () => {
  const directives = readBuild("robots.txt")
    .split(/\r?\n/)
    .map((line) => line.split("#")[0].trim())
    .filter(Boolean);
  assert.deepEqual(
    directives.filter((line) => /^sitemap\s*:/i.test(line)),
    [`Sitemap: ${sitemapUrl}`],
    "/robots.txt expected exactly one canonical sitemap directive"
  );
  for (const line of directives) {
    assert.doesNotMatch(line, /^disallow\s*:\s*\S/i, "/robots.txt expected open landing crawling");
  }
});

for (const page of staticPages) {
  test(`${page.path} serves complete HTML before JavaScript`, () => {
    checkStaticPage(readBuild(page.file), page);
  });
}

test("the shared blog shell leaves canonical and robots to the loaded post", () => {
  const { document } = new JSDOM(readBuild("blog.html")).window;
  assert.equal(document.querySelector('link[rel="canonical"]'), null);
  assert.deepEqual(metaValues(document, "robots"), []);
  checkShareTags(document, "/blog");
});

test("404.html tells visitors and crawlers that the page is missing", () => {
  const { document } = new JSDOM(readBuild("404.html")).window;
  assert.deepEqual(metaValues(document, "robots"), ["noindex, nofollow"]);
  assert.equal(document.querySelector("h1").textContent, "This page does not exist.");
});

test("Vercel serves each known page from a built file and leaves other paths to 404.html", () => {
  const files = new Map(vercel.rewrites.map((route) => [route.source, route.destination]));
  for (const { path, file } of staticPages) {
    assert.equal(files.get(path), `/${file}`, `${path} rewrite`);
  }
  assert.equal(files.get("/blog"), "/api/blog");
  assert.match(files.get("/blog/:slug"), /^\/api\/blog\?/);
  assert.match(files.get("/sitemap.xml"), /^\/api\/blog\?/);
  for (const [source, destination] of files) {
    if (
      destination.startsWith("/") &&
      !destination.includes(":") &&
      !destination.startsWith("/api/")
    ) {
      readBuild(destination.slice(1));
    }
    assert.doesNotMatch(source, /^\/(\(|:)/, `${source} would answer unknown URLs with a page`);
  }
});

test("no built file hides a route that Vercel renders on request", () => {
  readBuild("index.html");
  const rendered = vercel.rewrites.filter(({ destination }) => destination.startsWith("/api/"));
  assert.ok(rendered.some(({ source }) => source === "/sitemap.xml"));
  for (const { source } of rendered) {
    // Vercel serves files from dist before it applies rewrites.
    assert.ok(!existsSync(new URL("../dist" + source, import.meta.url)), `dist${source}`);
  }
});

test("rejects a duplicate canonical URL", () => {
  const sitemap = baseSitemap.replace("</urlset>", `<url><loc>${origin}/</loc></url></urlset>`);
  assert.throws(() => checkSitemap(sitemap), /corely\.one\/.*duplicate/);
});

for (const path of ["/privacy", "/terms"]) {
  test(`rejects ${path} appearing in the sitemap`, () => {
    const sitemap = baseSitemap.replace(
      "</urlset>",
      `<url><loc>${origin}${path}</loc></url></urlset>`
    );
    assert.throws(() => checkSitemap(sitemap), new RegExp(`approved canonical URL.*${path}`));
  });
}

test("rejects an incorrect canonical on the homepage", () => {
  const page = staticPages[0];
  const html = readBuild(page.file).replace(
    `rel="canonical" href="${origin}/"`,
    `rel="canonical" href="${origin}/office"`
  );
  assert.throws(() => checkStaticPage(html, page), /expected one absolute self-canonical/);
});

test("rejects a broken Office alternate link", () => {
  const page = staticPages.find(({ locale }) => locale === "vi");
  const html = readBuild(page.file).replace(
    `hreflang="de" href="${origin}/de/corely-office"`,
    `hreflang="de" href="${origin}/office"`
  );
  assert.throws(() => checkStaticPage(html, page), /expected reciprocal Office hreflang/);
});
