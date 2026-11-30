import { afterEach, expect, it, vi } from "vitest";
import { createPublicApiClient } from "./core";

afterEach(() => vi.unstubAllGlobals());

it.each([
  ["überblick", "/posts/%C3%BCberblick"],
  ["Release 1.2", "/posts/Release%201.2"],
  ["billing/notes?#", "/posts/billing%2Fnotes%3F%23"],
  ["billing%2Fnotes", "/posts/billing%252Fnotes"],
  [".", "/post?slug=."],
  ["..", "/post?slug=.."],
])("looks up the exact published slug %s", async (slug, suffix) => {
  const timestamp = "2026-11-30T09:00:00Z";
  const fetchMock = vi.fn().mockResolvedValue(
    Response.json({
      post: {
        id: "post-1",
        tenantId: "tenant-1",
        workspaceId: "workspace-1",
        slug,
        title: "Billing guide",
        contentHtml: "<p>Guide</p>",
        contentText: "Guide",
        publishedAt: timestamp,
        createdAt: timestamp,
        updatedAt: timestamp,
      },
    })
  );
  vi.stubGlobal("fetch", fetchMock);

  const api = createPublicApiClient({ baseUrl: "https://api.corely.one" });
  await expect(api.getBlogPost(slug, "ha-corely")).resolves.toMatchObject({ post: { slug } });
  expect(fetchMock).toHaveBeenCalledWith(
    `https://api.corely.one/w/ha-corely/public/cms${suffix}`,
    expect.objectContaining({ credentials: "omit", method: "GET" })
  );
});
