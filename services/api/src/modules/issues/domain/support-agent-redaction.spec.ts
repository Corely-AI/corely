import { describe, expect, it } from "vitest";
import { redactSupportAgentText } from "./support-agent-redaction";

describe("scheduled agent text projection", () => {
  it("clips without splitting a supplementary Unicode character", () => {
    expect(redactSupportAgentText("Hi 🌿", 4)).toBe("Hi ");
  });

  it("removes contact addresses, links and code-like words while retaining ordinary language", () => {
    const text = "Bonjour! help@example.invalid https://example.invalid/path A1B2-C3D4";
    expect(redactSupportAgentText(text, 4_000)).toBe(
      "Bonjour! [redacted contact or link] [redacted contact or link] [redacted code]"
    );
  });

  it("withholds credentials whose label is separated from the value", () => {
    expect(
      redactSupportAgentText("The value is on another line.\nABCD", 4_000, "Gift card question")
    ).toContain("[Message mentions a voucher or credential.");
    expect(redactSupportAgentText("Mã quà tặng\nABCD", 4_000)).not.toContain("ABCD");
    expect(redactSupportAgentText("voucher_code=ALPHA", 4_000)).not.toContain("ALPHA");
    for (const context of [
      "Redemption code",
      "Gift code",
      "Claim code",
      "Einlösecode",
      "Mã đổi quà",
    ]) {
      expect(redactSupportAgentText(`${context}\nalpha`, 4_000)).not.toContain("alpha");
    }
    expect(redactSupportAgentText("Bonjour!\nALPHA\nMerci.", 4_000)).toBe(
      "Bonjour!\n[redacted code]\nMerci."
    );
  });
});
