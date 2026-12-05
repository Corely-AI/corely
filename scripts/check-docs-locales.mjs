import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { corelyLocales } from "../packages/contracts/src/localization.ts";

const docs = new URL("../docs-site/", import.meta.url);
const read = (file) => readFileSync(new URL(file, docs), "utf8");
const { navigation } = JSON.parse(read("docs.json"));
const locales = navigation.languages;
const pagesByGroup = ({ tabs }) => tabs.map(({ groups }) => groups.map(({ pages }) => pages));

assert.deepEqual(
  locales.map(({ language }) => language),
  corelyLocales.map((locale) => (locale === "pt-PT" ? "pt" : locale)),
  "The docs language picker must match the app's supported locales"
);
const defaultLocale = locales.find(({ default: isDefault }) => isDefault);
assert.equal(defaultLocale?.language, "en", "English is the unprefixed default");
const defaultGroups = pagesByGroup(defaultLocale);
let pageCount = 0;

for (const locale of locales) {
  const prefix = locale.language === "en" ? "" : `${locale.language}/`;
  const groups = pagesByGroup(locale);
  assert.deepEqual(
    groups,
    defaultGroups.map((tab) => tab.map((group) => group.map((path) => `${prefix}${path}`))),
    `Missing or misordered navigation pages for ${locale.language}`
  );
  const pages = new Set(groups.flat(2));
  for (const page of pages) {
    const source = read(`${page}.mdx`);
    const header = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)?.[1] ?? "";
    assert.match(header, /^title:[ \t]*\S/m, `${page} needs a title`);
    assert.match(header, /^description:[ \t]*\S/m, `${page} needs a description`);

    for (const [, href] of source.matchAll(/\]\((\/(?!\/)[^\s)]+)\)/g)) {
      const target = new URL(href, "https://docs.corely.one").pathname.slice(1);
      if (target.startsWith("images/") || target.startsWith("files/")) {
        assert.ok(existsSync(new URL(target, docs)), `${page} links to missing asset ${href}`);
      } else {
        const route = target.endsWith("/") || !target ? `${target}index` : target;
        assert.ok(pages.has(route), `${page} links outside its localized pages at ${href}`);
      }
    }
    pageCount += 1;
  }
}

console.log(`Checked ${pageCount} pages across ${locales.length} locales.`);
