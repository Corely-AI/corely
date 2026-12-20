import { describe, expect, it } from "vitest";
import {
  renderMergeFields,
  unknownMergeFields,
  usesUnsubscribeUrl,
  withUnsubscribeFooter,
  type MergeValues,
} from "./merge-fields";

const values: MergeValues = {
  firstName: "Ana",
  lastName: "<Lee>",
  displayName: "Ana Lee",
  email: "ana@example.com",
  companyName: "",
  unsubscribeUrl: "https://api.example.com/crm-mail/unsubscribe?token=t",
};

describe("merge fields", () => {
  it("replaces fields and falls back when a value is empty", () => {
    expect(
      renderMergeFields("Hi {{ firstName }} from {{companyName|your team}}", values, "text")
    ).toBe("Hi Ana from your team");
  });

  it("escapes values in HTML but not in text", () => {
    expect(renderMergeFields("<b>{{lastName}}</b>", values, "html")).toBe("<b>&lt;Lee&gt;</b>");
    expect(renderMergeFields("{{lastName}}", values, "text")).toBe("<Lee>");
  });

  it("keeps subjects on one line", () => {
    expect(
      renderMergeFields(
        "Hello {{firstName}}",
        { ...values, firstName: "A\r\nBcc: x@y.z" },
        "subject"
      )
    ).toBe("Hello A Bcc: x@y.z");
  });

  it("reports unsupported fields", () => {
    expect(unknownMergeFields("{{firstName}} {{plan}} {{plan}} {{ city|x }}")).toEqual([
      "plan",
      "city",
    ]);
  });

  it("adds an unsubscribe footer only when the template has no placeholder", () => {
    expect(usesUnsubscribeUrl("Bye {{unsubscribeUrl}}")).toBe(true);
    expect(withUnsubscribeFooter("Body", "text", false)).toContain("{{unsubscribeUrl}}");
    expect(withUnsubscribeFooter("Body {{unsubscribeUrl}}", "text", true)).toBe(
      "Body {{unsubscribeUrl}}"
    );
  });
});
