import type { ApiClient } from "@corely/auth-client";
import {
  ClaimableShiftListSchema,
  OperationalRequestSchema,
  SwapOptionsSchema,
  type OperationalRequest,
  type ShiftRequestDraft,
  type SwapOptionsQuery,
} from "@corely/contracts";

/** The draft was created but could not be submitted; it stays visible in Requests. */
export class ShiftRequestNotSubmitted extends Error {
  constructor(
    readonly requestId: string,
    readonly failure: unknown
  ) {
    super("The shift request was saved as a draft but not submitted");
    this.name = "ShiftRequestNotSubmitted";
  }
}

/**
 * SHIFT-04 staff self-service: claimable open shifts and swap options from Shifts, and claim or
 * swap proposals as Requests. Shifts never writes request records; Requests reviews them.
 */
export function createShiftRequestsClient(api: Pick<ApiClient, "request">, workspaceId: string) {
  async function request(path: string, init: RequestInit, signal?: AbortSignal, key?: string) {
    if (!workspaceId) {
      throw new Error("Workspace required");
    }
    return api.request(
      path,
      { ...init, headers: { ...init.headers, "X-Workspace-Id": workspaceId } },
      { workspaceScope: "none", signal, idempotencyKey: key }
    );
  }
  const post = (path: string, body: unknown, key: string) =>
    request(
      path,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      undefined,
      key
    );

  return {
    openShifts: async (range: { from: string; to: string }, signal: AbortSignal) =>
      ClaimableShiftListSchema.parse(
        await request(`/shifts/me/open-shifts?${new URLSearchParams(range)}`, {}, signal)
      ),
    swapOptions: async (query: SwapOptionsQuery, signal: AbortSignal) =>
      SwapOptionsSchema.parse(
        await request(`/shifts/me/swap-options?${new URLSearchParams(query)}`, {}, signal)
      ),
    /**
     * Creates the request and submits it for review. `key` is reused for retries: the create
     * replays and only the submit is attempted again.
     */
    async propose(draft: ShiftRequestDraft, key: string): Promise<OperationalRequest> {
      const created = OperationalRequestSchema.parse(
        await post("/operational-requests", draft, `${key}:create`)
      );
      if (created.status !== "DRAFT") {
        return created;
      }
      try {
        return OperationalRequestSchema.parse(
          await post(
            `/operational-requests/${encodeURIComponent(created.id)}/submit`,
            { version: created.version },
            `${key}:submit`
          )
        );
      } catch (failure) {
        throw new ShiftRequestNotSubmitted(created.id, failure);
      }
    },
  };
}
export type ShiftRequestsClient = ReturnType<typeof createShiftRequestsClient>;
