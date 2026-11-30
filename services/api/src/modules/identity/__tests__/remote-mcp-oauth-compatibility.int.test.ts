import { describe, expect, it, vi } from "vitest";
import { openFixture, param, routes } from "../testkit/remote-mcp-oauth-fixture";

describe.skipIf(!process.env.SSO_TEST_DATABASE_URL)("Remote MCP OAuth compatibility", () => {
  it("accepts omitted state and unknown parameters while preserving PKCE and rejecting duplicate fields", async () => {
    const { fixture, client, authQuery, authorize, preview, decide, exchange } =
      await openFixture();
    try {
      const request = await authorize({ state: undefined, custom_parameter: "ignored" });
      const callback = await decide((await preview(request)).approval);
      expect(callback.searchParams.has("state")).toBe(false);
      const code = param(callback, "code");
      expect((await exchange(code, { code_verifier: ["a", "b"] }).expect(400)).body).toEqual({
        error: "invalid_request",
      });
      await exchange(
        code,
        Object.fromEntries(Array.from({ length: 5 }, (_, index) => ["custom_" + index, "ignored"]))
      ).expect(200);

      const denied = await decide(
        (await preview(await authorize({ state: undefined }))).approval,
        "deny"
      );
      expect(denied.searchParams.get("error")).toBe("access_denied");
      expect(denied.searchParams.has("state")).toBe(false);

      for (const state of ["", ["first", "second"], "s".repeat(513)]) {
        const response = await client
          .get(routes.authorization)
          .query({ ...authQuery, state })
          .expect(302);
        const failure = new URL(response.headers.location);
        expect(failure.searchParams.get("error")).toBe("invalid_request");
        expect(failure.searchParams.has("state")).toBe(false);
      }
    } finally {
      await fixture.cleanup();
    }
  }, 15_000);

  it("round-trips a large valid consent without expanding the approval token", async () => {
    const { fixture, authorize, preview, decide } = await openFixture();
    try {
      const state = "\0".repeat(310);
      const request = await authorize({ state });
      const { approval } = await preview(request);
      expect(request.length).toBeGreaterThan(2950);
      expect(approval.length).toBe(request.length);
      expect((await decide(approval)).searchParams.get("state")).toBe(state);
    } finally {
      await fixture.cleanup();
    }
  }, 15_000);

  it("rejects a code that expires during the permission lookup", async () => {
    const { fixture, authorize, preview, decide, exchange } = await openFixture();
    try {
      const code = param(await decide((await preview(await authorize())).approval), "code");
      const execute = fixture.permissions.execute.bind(fixture.permissions);
      vi.spyOn(fixture.permissions, "execute").mockImplementationOnce(async (actor) => {
        const result = await execute(actor);
        fixture.advance(60_000);
        return result;
      });
      expect((await exchange(code).expect(400)).body).toEqual({ error: "invalid_grant" });
    } finally {
      await fixture.cleanup();
    }
  }, 15_000);
});
