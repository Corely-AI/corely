import { afterEach, describe, expect, it, vi } from "vitest";
import { GoogleGmailClient } from "@corely/integrations-google-gmail";

const messageResponse = {
  id: "msg-1",
  threadId: "thread-1",
  snippet: "Preview text",
  internalDate: "1797710000000",
  payload: {
    headers: [
      { name: "From", value: "Pat Example <pat@example.com>" },
      { name: "To", value: "owner@example.com" },
      { name: "Subject", value: "Quote follow-up" },
      { name: "Date", value: "Sat, 19 Dec 2026 20:00:00 +0000" },
    ],
  },
};

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("GoogleGmailClient.syncMailbox", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks Gmail for each metadata header separately and keeps sender and subject", async () => {
    const requested: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = new URL(typeof input === "string" ? input : input.toString());
        requested.push(url);
        if (url.pathname === "/gmail/v1/users/me/messages") {
          return jsonResponse({ messages: [{ id: "msg-1", threadId: "thread-1" }] });
        }
        return jsonResponse(messageResponse);
      })
    );

    const result = await new GoogleGmailClient().syncMailbox({ accessToken: "synthetic-token" });

    const messageRequest = requested.find((url) => url.pathname.endsWith("/messages/msg-1"));
    expect(messageRequest?.searchParams.get("format")).toBe("metadata");
    expect(messageRequest?.searchParams.getAll("metadataHeaders")).toEqual([
      "From",
      "To",
      "Cc",
      "Bcc",
      "Subject",
      "Date",
      "In-Reply-To",
      "Message-ID",
      "Auto-Submitted",
      "Precedence",
      "List-Id",
      "Return-Path",
      "Content-Type",
    ]);
    expect(result.messages[0]).toMatchObject({
      externalId: "msg-1",
      subject: "Quote follow-up",
      from: { email: "pat@example.com" },
      to: [{ email: "owner@example.com" }],
    });
  });

  it("leaves out unset query values", async () => {
    const requested: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        requested.push(new URL(typeof input === "string" ? input : input.toString()));
        return jsonResponse({});
      })
    );

    await new GoogleGmailClient().syncMailbox({ accessToken: "synthetic-token" });

    expect(requested).toHaveLength(1);
    expect(requested[0].searchParams.has("pageToken")).toBe(false);
    expect(requested[0].searchParams.has("q")).toBe(false);
    expect(requested[0].searchParams.get("maxResults")).toBe("50");
  });
});
