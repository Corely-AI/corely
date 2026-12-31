import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import middleware from "../../middleware";

describe("published website middleware", () => {
  it("uses the HTTP host for routing and the listener for an internal rewrite", async () => {
    const request = new NextRequest("http://localhost:8130/calendar.v2", {
      headers: { host: "fixture.example.invalid:8130" },
    });

    const response = await middleware(request);

    expect(response.headers.get("x-middleware-rewrite")).toBe(
      "http://localhost:8130/site-render/calendar.v2"
    );
  });

  it("keeps the original workspace host and query when redirecting a legacy link", async () => {
    const request = new NextRequest("https://localhost:8130/w/acme/about?preview=1", {
      headers: { host: "acme.my.corely.one" },
    });

    const response = await middleware(request);

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://acme.my.corely.one/about?preview=1");
  });
});
