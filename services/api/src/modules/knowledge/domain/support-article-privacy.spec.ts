import { describe, expect, it } from "vitest";
import { containsRestrictedSupportArticleText } from "./support-article-privacy";

describe("support article privacy", () => {
  it.each(["The settings change takes effect on 2026-04-15.", "Review again on 2028-02-29."])(
    "allows ordinary calendar dates in %s",
    (body) => expect(containsRestrictedSupportArticleText(body)).toBe(false)
  );

  it.each([
    "For help, call +1 (202) 555-0148.",
    "Contact synthetic@example.invalid after 2026-04-15.",
    "The case reference is SYN-97235.",
    "See https://example.invalid/private.",
    "The remaining value is 2026-02-31.",
  ])("rejects restricted content in %s", (body) => {
    expect(containsRestrictedSupportArticleText(body)).toBe(true);
  });

  it("accepts a long article without finding contact details in ordinary text", () => {
    expect(containsRestrictedSupportArticleText("documentation".repeat(1_500))).toBe(false);
  });
});
