import { describe, expect, it } from "vitest";
import users from "./fixtures/clockify/users.json";
import pageOne from "./fixtures/clockify/entries-page-1.json";
import pageTwo from "./fixtures/clockify/entries-page-2.json";
import {
  ClockifyHttpClient,
  type FetchLike,
} from "../infrastructure/clockify/clockify-http.client";
import { ClockifyRequestError } from "../application/ports/clockify-client.port";
import { TimeRecordSchema } from "@corely/contracts";
import {
  MAX_PROVIDER_ID_LENGTH,
  mapClockifyEntry,
  mapClockifyUser,
} from "../infrastructure/clockify/clockify-mapping";
import { importUserEntries } from "../domain/source-import";

// Recorded synthetic fixtures only; no test calls the live Clockify service.
type Reply = { status: number; body?: unknown; lastPage?: string; throws?: boolean };
function fakeFetch(replies: Reply[]) {
  const calls: Array<{ url: string; method: string; headers: Record<string, string> }> = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers });
    const reply = replies.shift() ?? { status: 200, body: [] };
    if (reply.throws) {
      throw new TypeError("network down");
    }
    return {
      status: reply.status,
      ok: reply.status >= 200 && reply.status < 300,
      headers: { get: (name: string) => (name === "Last-Page" ? (reply.lastPage ?? null) : null) },
      json: async () => reply.body,
    };
  };
  return { fetch, calls };
}
const credentials = {
  apiKey: "synthetic-key-123",
  clockifyWorkspaceId: "5f1wks00000000000000000w",
  region: "euc1" as const,
};
const window = { from: "2026-10-31T23:00:00.000Z", to: "2026-11-30T23:00:00.000Z" };

describe("Clockify HTTP client (fixtures)", () => {
  it("lists users from the regional allow-listed host with the API key header only", async () => {
    const { fetch, calls } = fakeFetch([{ status: 200, body: users, lastPage: "true" }]);
    const result = await new ClockifyHttpClient({ fetch }).listUsers(credentials);
    expect(result).toEqual([
      {
        id: "5f1usr0000000000000000a1",
        name: "Ada Synthetic",
        email: "ada.synthetic@example.invalid",
        status: "ACTIVE",
      },
      {
        id: "5f1usr0000000000000000b2",
        name: "Ben Synthetic",
        email: "ben.synthetic@example.invalid",
        status: "ACTIVE",
      },
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("GET");
    expect(calls[0].url).toBe(
      "https://euc1.clockify.me/api/v1/workspaces/5f1wks00000000000000000w/users?page=1&page-size=200"
    );
    expect(calls[0].headers["X-Api-Key"]).toBe("synthetic-key-123");
  });

  it("pages entries until Last-Page and maps entry types defensively", async () => {
    const { fetch, calls } = fakeFetch([
      { status: 200, body: pageOne, lastPage: "false" },
      { status: 200, body: pageTwo, lastPage: "true" },
    ]);
    const client = new ClockifyHttpClient({ fetch, pageSize: 2 });
    const result = await client.listEntries(credentials, "5f1usr0000000000000000a1", window);
    expect(calls.map((call) => new URL(call.url).searchParams.get("page"))).toEqual(["1", "2"]);
    const url = new URL(calls[0].url);
    expect(url.pathname).toBe(
      "/api/v1/workspaces/5f1wks00000000000000000w/user/5f1usr0000000000000000a1/time-entries"
    );
    // Clockify range parameters are sent without fractional seconds.
    expect(url.searchParams.get("start")).toBe("2026-10-31T23:00:00Z");
    expect(url.searchParams.get("end")).toBe("2026-11-30T23:00:00Z");
    expect(result.entries.map((entry) => [entry.entryId, entry.type, entry.endAt])).toEqual([
      ["5f1ent00000000000000r001", "REGULAR", "2026-11-02T12:00:00.000Z"],
      ["5f1ent00000000000000b001", "BREAK", "2026-11-02T12:30:00.000Z"],
      ["5f1ent00000000000000h001", "HOLIDAY", "2026-11-03T08:00:00.000Z"],
      ["5f1ent00000000000000t001", "TIME_OFF", "2026-11-04T16:00:00.000Z"],
      // Missing type is a classic REGULAR timer; a missing end means running.
      ["5f1ent00000000000000x001", "REGULAR", null],
    ]);
    expect(result.entries[1].description).toBeNull();
    // Unknown type and unparseable interval are counted, never imported, but their ids are
    // reported so the import never marks the stored records as removed at the source.
    expect(result.unsupported).toBe(2);
    expect(result.unsupportedIds).toHaveLength(2);
    expect(result).toMatchObject({ complete: true, pages: 2, largestPage: 5 });
  });

  it("keeps paging after a short page when Clockify caps the page size, until an empty page", async () => {
    // The service may return fewer items than requested on a page that is not the last one.
    const { fetch, calls } = fakeFetch([
      { status: 200, body: pageOne },
      { status: 200, body: pageTwo },
      { status: 200, body: [] },
    ]);
    const result = await new ClockifyHttpClient({ fetch, pageSize: 200 }).listEntries(
      credentials,
      "5f1usr0000000000000000a1",
      window
    );
    expect(calls).toHaveLength(3);
    expect(result.entries).toHaveLength(5);
    expect(result).toMatchObject({ complete: true, pages: 3, largestPage: 5 });
  });

  it("reports an entry without a usable id as an incomplete read", async () => {
    const tooLong = "x".repeat(151);
    const { fetch } = fakeFetch([
      {
        status: 200,
        lastPage: "true",
        body: [
          {
            id: tooLong,
            userId: "5f1usr0000000000000000a1",
            timeInterval: { start: "2026-11-02T08:00:00Z", end: "2026-11-02T09:00:00Z" },
          },
        ],
      },
    ]);
    const result = await new ClockifyHttpClient({ fetch }).listEntries(
      credentials,
      "5f1usr0000000000000000a1",
      window
    );
    expect(result).toMatchObject({
      entries: [],
      unsupported: 1,
      unsupportedIds: [],
      complete: false,
    });
  });

  it.each([
    [401, "auth"],
    [403, "auth"],
    [429, "rate_limited"],
    [503, "unavailable"],
    [404, "invalid_response"],
  ])("classifies HTTP %s as %s", async (status, kind) => {
    const { fetch } = fakeFetch([{ status, body: { message: "synthetic" } }]);
    const error = await new ClockifyHttpClient({ fetch })
      .listEntries(credentials, "5f1usr0000000000000000a1", window)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ClockifyRequestError);
    expect((error as ClockifyRequestError).kind).toBe(kind);
    expect(String((error as Error).message)).not.toContain(credentials.apiKey);
  });

  it("treats network failures and non-array bodies as errors and endless paging as incomplete", async () => {
    const network = fakeFetch([{ status: 0, throws: true }]);
    await expect(
      new ClockifyHttpClient({ fetch: network.fetch }).listUsers(credentials)
    ).rejects.toMatchObject({ kind: "unavailable" });
    const invalid = fakeFetch([{ status: 200, body: { items: [] } }]);
    await expect(
      new ClockifyHttpClient({ fetch: invalid.fetch }).listUsers(credentials)
    ).rejects.toMatchObject({ kind: "invalid_response" });
    const endless = fakeFetch(
      Array.from({ length: 3 }, () => ({ status: 200, body: pageOne, lastPage: "false" }))
    );
    await expect(
      new ClockifyHttpClient({ fetch: endless.fetch, pageSize: 2, maxPages: 2 }).listEntries(
        credentials,
        "5f1usr0000000000000000a1",
        window
      )
    ).resolves.toMatchObject({ complete: false, pages: 2 });
  });

  it("caps provider ids so every imported record id fits the contract", () => {
    const longest = "y".repeat(MAX_PROVIDER_ID_LENGTH);
    const mapped = mapClockifyEntry({
      id: longest,
      userId: "u1",
      timeInterval: { start: "2026-11-02T08:00:00Z", end: "2026-11-02T09:00:00Z" },
    });
    expect(mapped.kind).toBe("entry");
    const entry = mapped.kind === "entry" ? mapped.entry : null;
    const stored = importUserEntries([], entry ? [entry] : [], {
      workspaceId: "ws",
      connectionId: "conn",
      providerWorkspaceId: "cws",
      providerUserId: "u1",
      staffId: "staff-1",
      seenAt: "2026-11-30T00:00:00.000Z",
      windowFrom: window.from,
      windowTo: window.to,
    }).changed;
    expect(() => TimeRecordSchema.parse(stored[0])).not.toThrow();
    expect(mapClockifyUser({ id: `${longest}z`, name: "Too long" })).toBeNull();
    expect(
      mapClockifyEntry({
        id: `${longest}z`,
        userId: "u1",
        timeInterval: { start: "2026-11-02T08:00:00Z" },
      })
    ).toEqual({ kind: "unsupported", entryId: null });
  });

  it("rejects a workspace ID that could alter the request path", async () => {
    const { fetch, calls } = fakeFetch([]);
    await expect(
      new ClockifyHttpClient({ fetch }).listUsers({ ...credentials, clockifyWorkspaceId: "../x" })
    ).rejects.toMatchObject({ kind: "invalid_response" });
    expect(calls).toHaveLength(0);
  });
});
