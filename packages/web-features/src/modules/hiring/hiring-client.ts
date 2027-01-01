import type { ApiClient } from "@corely/auth-client";
import { HiringRegisterSchema } from "@corely/contracts";

export function createHiringClient(api: Pick<ApiClient, "request">, workspace: string) {
  function request<T>(
    path: string,
    signal: AbortSignal,
    options: RequestInit = {},
    idempotencyKey?: string,
    parseJson = true
  ) {
    if (!workspace) {
      throw new Error("Missing workspace");
    }
    return api.request<T>(
      "/hiring" + path,
      {
        ...options,
        cache: "no-store",
        headers: { ...options.headers, "X-Workspace-Id": workspace },
      },
      {
        workspaceScope: "none",
        signal,
        idempotencyKey,
        parseJson,
      }
    );
  }
  return {
    load: async (signal: AbortSignal) => HiringRegisterSchema.parse(await request("", signal)),
    command: (body: string, key: string, signal: AbortSignal) =>
      request<{ id: string }>(
        "/commands",
        signal,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
        },
        key
      ),
    download: async (candidate: string, id: string, signal: AbortSignal) => {
      const response = await request<Response>(
        "/candidates/" + encodeURIComponent(candidate) + "/documents/" + encodeURIComponent(id),
        signal,
        {},
        undefined,
        false
      );
      return response.blob();
    },
  };
}
export type HiringClient = ReturnType<typeof createHiringClient>;
export function statusOf(error: unknown) {
  return typeof error === "object" && error && "status" in error ? Number(error.status) : 0;
}
export function denied(error: unknown) {
  return [401, 403, 404].includes(statusOf(error));
}
