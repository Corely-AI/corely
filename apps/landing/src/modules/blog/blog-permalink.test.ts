import { describe, expect, it } from "vitest";
import { blogPostPath, blogPostSlug } from "./blog-permalink";

describe("CMS article permalinks", () => {
  it.each([
    "time-tracking-and-invoicing-for-freelancers",
    "Getting-Started",
    "überblick",
    "pricing_guide",
    "Release 1.2",
    "billing/notes?#",
    "billing%2Fnotes",
    "article",
    ".",
    "..",
  ])("preserves the CMS slug %s", (slug) => {
    const url = new URL(blogPostPath(slug), "https://corely.one");
    expect(blogPostSlug(url.pathname, url.search)).toBe(slug);
  });

  it("preserves the existing guide destination", () => {
    expect(blogPostPath("time-tracking-and-invoicing-for-freelancers")).toBe(
      "/blog/time-tracking-and-invoicing-for-freelancers"
    );
  });

  it("ignores unexpected query overrides and handles invalid URL escapes", () => {
    expect(blogPostSlug("/blog/article", "?slug=another-post")).toBe("article");
    expect(blogPostSlug("/blog/%GG", "")).toBe("");
  });
});
