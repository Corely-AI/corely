import { describe, expect, it } from "vitest";
import {
  ClockifyRequestError,
  type ClockifyClientPort,
} from "../application/ports/clockify-client.port";
import type { SourceEntry } from "../domain/source-import";
import { proofInputFromEnv, runClockifyProof } from "../infrastructure/clockify/clockify-proof";

const entry = (
  entryId: string,
  userId: string,
  startAt: string,
  endAt: string | null,
  type: SourceEntry["type"] = "REGULAR"
): SourceEntry => ({ entryId, userId, startAt, endAt, type, description: "private text" });

function stubClient(failSecondUser = false): ClockifyClientPort {
  return {
    listUsers: async () => [
      { id: "u1", name: "Ada Synthetic", email: null, status: "ACTIVE" },
      { id: "u2", name: "Ben Synthetic", email: null, status: "ACTIVE" },
    ],
    listEntries: async (_credentials, userId) => {
      if (userId === "u2" && failSecondUser) {
        throw new ClockifyRequestError("rate_limited", 429);
      }
      return userId === "u1"
        ? {
            entries: [
              entry("e1", "u1", "2026-11-02T08:00:00.000Z", "2026-11-02T16:00:00.000Z"),
              entry("e2", "u1", "2026-11-02T11:00:00.000Z", "2026-11-02T11:30:00.000Z", "BREAK"),
              entry("e3", "u1", "2026-11-03T08:00:00.000Z", null),
            ],
            unsupported: 1,
            unsupportedIds: ["e-unknown"],
            complete: true,
            pages: 2,
            largestPage: 50,
          }
        : {
            entries: [entry("e4", "u2", "2026-11-04T22:00:00.000Z", "2026-11-05T02:00:00.000Z")],
            unsupported: 0,
            unsupportedIds: [],
            complete: false,
            pages: 100,
            largestPage: 1,
          };
    },
  };
}

const input = {
  apiKey: "synthetic-key-123",
  clockifyWorkspaceId: "wks1",
  region: "global" as const,
  timeZone: "Europe/Berlin",
  month: "2026-11",
  maxUsers: 5,
};

describe("Clockify live proof (synthetic)", () => {
  it("reports aggregate counts only and proves replay is unchanged", async () => {
    const report = await runClockifyProof(stubClient(), input);
    expect(report).toMatchObject({
      // One synthetic read hit the page limit, so the proof is partial.
      status: "partial",
      error: null,
      window: { from: "2026-10-31T23:00:00.000Z", to: "2026-11-30T23:00:00.000Z" },
      users: 2,
      usersRead: 2,
      entries: 4,
      unsupported: 1,
      pages: 102,
      effectivePageSize: 50,
      incompleteReads: 1,
      types: { REGULAR: 3, BREAK: 1 },
      replayUnchanged: true,
    });
    expect(report.flags.running).toBe(1);
    expect(report.flags.crossesMidnight).toBe(1);
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain("synthetic-key-123");
    expect(serialized).not.toContain("Ada");
    expect(serialized).not.toContain("private text");
  });

  it("reports a partial read when Clockify rate-limits mid-way", async () => {
    const report = await runClockifyProof(stubClient(true), input);
    expect(report).toMatchObject({
      status: "partial",
      error: "rate_limited",
      providerStatus: 429,
      usersRead: 1,
    });
  });

  it("validates environment settings without echoing the key", () => {
    expect(() => proofInputFromEnv({})).toThrow("CLOCKIFY_API_KEY is required");
    expect(() =>
      proofInputFromEnv({ CLOCKIFY_API_KEY: "secret-value-1", CLOCKIFY_WORKSPACE_ID: "bad id" })
    ).toThrow(/^CLOCKIFY_WORKSPACE_ID/);
    expect(() =>
      proofInputFromEnv({
        CLOCKIFY_API_KEY: "secret-value-1",
        CLOCKIFY_WORKSPACE_ID: "wks1",
        CLOCKIFY_REGION: "mars",
      })
    ).toThrow(/^CLOCKIFY_REGION/);
    expect(
      proofInputFromEnv({
        CLOCKIFY_API_KEY: "secret-value-1",
        CLOCKIFY_WORKSPACE_ID: "wks1",
        CLOCKIFY_REGION: "euc1",
        CLOCKIFY_MONTH: "2026-11",
      })
    ).toMatchObject({ region: "euc1", month: "2026-11", timeZone: "Europe/Berlin", maxUsers: 5 });
  });
});
