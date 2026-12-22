import { afterEach, describe, expect, it, vi } from "vitest";
import { MicrosoftGraphMailClient } from "@corely/integrations-microsoft-graph-mail";

describe("Microsoft 365 mailbox sync", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("restarts legacy delta projections and resolves the exact Sent Item even for an old reply", async () => {
    const parent = "<older@example.test>";
    const next =
      "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$skiptoken=outreach";
    const requested: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const request = new URL(input);
        requested.push(request);
        if (request.pathname.endsWith("/sentitems/messages")) {
          expect(request.searchParams.get("$filter")).toBe("internetMessageId eq '" + parent + "'");
          return Response.json({
            value: [
              {
                id: "older-sent-item",
                internetMessageId: parent,
                internetMessageHeaders: [{ name: "X-Corely-Outreach", value: "a".repeat(64) }],
              },
            ],
          });
        }
        if (request.searchParams.has("$skiptoken")) {
          return Response.json({
            value: [],
            "@odata.deltaLink": next.replace("skiptoken", "deltatoken"),
          });
        }
        return Response.json({
          "@odata.nextLink": next,
          value: [
            {
              id: "reply",
              from: { emailAddress: { address: "jane@example.test" } },
              internetMessageHeaders: [{ name: "In-Reply-To", value: parent }],
            },
          ],
        });
      })
    );

    const client = new MicrosoftGraphMailClient();
    const result = await client.syncMailbox({
      accessToken: "synthetic-token",
      deltaLink: next.replace("outreach", "legacy"),
    });
    expect(requested[0].searchParams.has("$skiptoken")).toBe(false);
    expect(requested[0].searchParams.get("$select")).toContain("internetMessageHeaders");
    expect(result.messages[0]).toMatchObject({
      replyKind: "human",
      replyToExternalId: "accepted:" + "a".repeat(64),
    });
    expect(result.hasMore).toBe(true);

    const resumed = await client.syncMailbox({
      accessToken: "synthetic-token",
      deltaLink: result.cursor!,
    });
    expect(requested.at(-1)?.href).toBe(next);
    expect(resumed.hasMore).toBe(false);
  });

  it("uses a separate received-time window for reminders", async () => {
    const searchSince = "2026-12-21T18:00:00.000Z";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const request = new URL(input);
        expect(request.pathname).toBe("/v1.0/me/mailFolders/inbox/messages");
        expect(request.searchParams.get("$filter")).toBe("receivedDateTime ge " + searchSince);
        return Response.json({ value: [] });
      })
    );
    const result = await new MicrosoftGraphMailClient().syncMailbox({
      accessToken: "synthetic-token",
      searchSince,
    });
    expect(result).toMatchObject({ messages: [], cursor: null, hasMore: false });
  });
});
