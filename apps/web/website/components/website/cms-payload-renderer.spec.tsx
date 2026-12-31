import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CmsPayloadRenderer } from "./cms-payload-renderer";

describe("published CMS HTML on the Backoffice origin", () => {
  it("preserves editorial content and removes executable or embedded markup from legacy HTML", () => {
    const html = renderToStaticMarkup(
      <CmsPayloadRenderer
        payload={
          '<h2>Opening hours</h2><script type="application/json">fixture</script><iframe title="fixture"></iframe><a href="https://example.invalid/about">About</a>'
        }
      />
    );
    expect(html).toContain("<h2>Opening hours</h2>");
    expect(html).toContain('href="https://example.invalid/about"');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<iframe");
  });
});
