import { ResendEmailSenderAdapter } from "@corely/email";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("Resend email sender", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    [
      "hi@example.invalid",
      "Example Buyer via Corely",
      '"Example Buyer via Corely" <hi@example.invalid>',
    ],
    ["Existing Name <hi@example.invalid>", "Corely", '"Corely" <hi@example.invalid>'],
    ["Existing Name <hi@example.invalid>", undefined, "Existing Name <hi@example.invalid>"],
    [
      "hi@example.invalid",
      'Name, "Inc."\r\nvia Corely',
      '"Name, \\"Inc.\\" via Corely" <hi@example.invalid>',
    ],
  ])(
    "formats the configured mailbox %s with display name %s",
    async (fromAddress, fromName, from) => {
      const fetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValue(Response.json({ id: "email-1" }));
      vi.stubGlobal("fetch", fetch);
      const adapter = new ResendEmailSenderAdapter({ apiKey: "test-key", fromAddress });
      await adapter.sendEmail({
        tenantId: "test-tenant",
        to: ["supplier@example.invalid"],
        subject: "Invoice requested",
        text: "Please submit your invoice.",
        ...(fromName ? { fromName } : {}),
        idempotencyKey: "test-request",
      });
      expect(fetch).toHaveBeenCalledTimes(1);
      const [, request] = fetch.mock.calls[0];
      expect(JSON.parse(String(request?.body))).toMatchObject({ from });
      expect(new Headers(request?.headers).get("Idempotency-Key")).toBe("test-request");
    }
  );
});
