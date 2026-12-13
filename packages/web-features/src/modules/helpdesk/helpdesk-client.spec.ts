import { ApiClient, AuthClient, type TokenStorage } from "@corely/auth-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createHelpdeskClient } from "./helpdesk-client";
import { requesterDetail } from "./helpdesk-fixtures";

describe("Helpdesk submission after token refresh", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    { cancelled: false, pinned: false },
    { cancelled: true, pinned: false },
    { cancelled: false, pinned: true },
  ])(
    "keeps the original workspace or aborts (cancelled: $cancelled, pinned: $pinned)",
    async ({ cancelled, pinned }) => {
      let workspace = pinned ? "workspace-b" : "workspace-a";
      const storage: TokenStorage = {
        setAccessToken: vi.fn(),
        getAccessToken: vi.fn(),
        setRefreshToken: vi.fn(),
        getRefreshToken: vi.fn(),
        setActiveWorkspaceId: vi.fn(),
        getActiveWorkspaceId: async () => workspace,
        clear: vi.fn(),
      };
      const apiUrl = "https://api.invalid";
      const authClient = new AuthClient({ apiUrl, storage });
      vi.spyOn(authClient, "getAccessToken")
        .mockReturnValueOnce("expired")
        .mockReturnValue("fresh");
      vi.spyOn(authClient, "ensureValidAccessToken").mockResolvedValue();
      const controller = new AbortController();
      vi.spyOn(authClient, "refreshAccessToken").mockImplementation(async () => {
        workspace = "workspace-b";
        if (cancelled) controller.abort();
      });
      const fetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(new Response(null, { status: 401 }))
        .mockResolvedValueOnce(
          new Response(JSON.stringify(requesterDetail()), {
            headers: { "Content-Type": "application/json" },
          })
        );
      vi.stubGlobal("fetch", fetch);
      const client = createHelpdeskClient(
        new ApiClient({ apiUrl, storage, authClient }),
        pinned ? "workspace-a" : undefined
      );
      const submit = client.submit(
        {
          category: "HARDWARE",
          title: "Broken monitor",
          description: "The screen is blank.",
          idempotencyKey: "initial-submit",
        },
        controller.signal
      );
      if (cancelled) {
        await expect(submit).rejects.toMatchObject({ name: "AbortError" });
        expect(fetch).toHaveBeenCalledTimes(1);
      } else {
        await expect(submit).resolves.toEqual(requesterDetail());
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(
          fetch.mock.calls.map(([, options]) => new Headers(options?.headers).get("X-Workspace-Id"))
        ).toEqual(["workspace-a", "workspace-a"]);
      }
    }
  );
});
