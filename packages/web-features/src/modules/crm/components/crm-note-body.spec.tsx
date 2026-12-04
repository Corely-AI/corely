// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup } from "@testing-library/react";
import { CrmNoteBody } from "./crm-note-body";
afterEach(cleanup);
describe("CRM note rendering", () => {
  it("preserves editor formatting without executable elements, attributes or URLs", () => {
    const { container } = render(
      <CrmNoteBody
        body={`<p><strong>Context</strong></p>
      <script>window.noteExecuted = true</script><img src=x onerror=alert(1)>
      <a href="javascript:alert(1)" onclick="alert(1)">Unsafe link</a>
      <a href="https://example.test" style="color:red" onclick="alert(1)">Reference</a>`}
      />
    );
    expect(screen.getByText("Context").tagName).toBe("STRONG");
    expect(container.querySelector("script, img, iframe, svg")).toBeNull();
    expect(screen.getByText("Unsafe link").getAttribute("href")).toBeNull();
    const reference = screen.getByRole("link", { name: "Reference" });
    expect(reference.getAttribute("href")).toBe("https://example.test");
    expect(reference.getAttribute("onclick")).toBeNull();
    expect(reference.getAttribute("style")).toBeNull();
    expect(reference.getAttribute("rel")).toBe("noopener noreferrer");
  });
  it("continues rendering plain Markdown notes", () => {
    render(<CrmNoteBody body="Review **the plan** before calling." />);
    expect(screen.getByText("the plan").tagName).toBe("STRONG");
  });
});
