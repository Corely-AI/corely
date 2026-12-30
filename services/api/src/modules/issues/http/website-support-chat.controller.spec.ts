import type { Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { WebsiteSupportChatController } from "./website-support-chat.controller";

vi.mock("../../website", () => ({ WebsiteApplication: class {} }));

describe("website chat admission", () => {
  it("keeps a returning conversation available when a site's new-session quota is full", async () => {
    const records = new Map<string, { value: unknown }>();
    const website = {
      resolvePublicPage: {
        resolveSupportChatScope: async (_host: string, _path: string, siteId: string) => ({
          tenantId: "synthetic-tenant",
          workspaceId: _path.includes("/sibling/") ? "sibling" : "workspace-" + siteId,
          siteId,
        }),
      },
    };
    const channels = {
      available: vi.fn().mockResolvedValue(true),
      matchesWebsiteSite: async ({ workspaceId }: { workspaceId: string }, siteId: string) =>
        workspaceId === "workspace-" + siteId,
      list: vi.fn().mockResolvedValue({ threads: [], nextAfter: null }),
    };
    const kv = {
      get: async ({ key }: { key: string }) => records.get(key),
      set: async ({ key, value }: { key: string; value: unknown }) => records.set(key, { value }),
    };
    const controller = new WebsiteSupportChatController(
      website as never,
      channels as never,
      kv as never
    );
    const cookie = vi.fn<(name: string, token: string) => void>();
    const res = { cookie } as unknown as Response;
    const request = (siteId: string, action: string, cookies?: Record<string, string>) =>
      controller.request(
        { siteId, path: "/w/" + siteId, action, ...(action === "list" ? { page: {} } : {}) },
        { get: () => "https://my.corely.one", ip: "192.0.2.1", cookies } as unknown as Request,
        res
      );

    await expect(request("first", "open")).resolves.toMatchObject({ returning: true });
    const [name, token] = cookie.mock.calls[0];
    for (let index = 1; index < 20; index += 1) {
      await request("first", "open");
    }
    await expect(request("first", "open")).rejects.toMatchObject({ status: 429 });
    await expect(request("first", "open", { [name]: token })).resolves.toMatchObject({
      returning: true,
    });
    await expect(request("first", "list", { [name]: token })).resolves.toMatchObject({
      threads: [],
    });
    expect(cookie).toHaveBeenCalledTimes(20);
    await expect(request("second", "open")).resolves.toMatchObject({ returning: true });
    expect(cookie).toHaveBeenCalledTimes(21);
    await expect(
      controller.request(
        { siteId: "first", path: "/w/sibling/help", action: "open" },
        { get: () => "https://my.corely.one", ip: "192.0.2.1" } as unknown as Request,
        res
      )
    ).rejects.toMatchObject({ status: 404 });
    expect(cookie).toHaveBeenCalledTimes(21);
  });
});
