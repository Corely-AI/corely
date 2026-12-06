import type { ApiClient } from "@corely/auth-client";
import { RosterCoverageSchema, ShiftCandidateListSchema } from "@corely/contracts";

/**
 * Coverage reads (SHIFT-02). Assignment and requirement commands return the roster and go
 * through `ShiftsClient.periodCommand`.
 */
export function createShiftsCoverageClient(api: Pick<ApiClient, "request">, workspaceId: string) {
  async function get(path: string, signal: AbortSignal) {
    if (!workspaceId) {
      throw new Error("Workspace required");
    }
    return api.request(
      `/shifts${path}`,
      { headers: { "X-Workspace-Id": workspaceId } },
      { workspaceScope: "none", signal }
    );
  }
  return {
    coverage: async (periodId: string, signal: AbortSignal) =>
      RosterCoverageSchema.parse(
        await get(`/periods/${encodeURIComponent(periodId)}/coverage`, signal)
      ),
    candidates: async (periodId: string, shiftId: string, signal: AbortSignal) =>
      ShiftCandidateListSchema.parse(
        await get(
          `/periods/${encodeURIComponent(periodId)}/shifts/${encodeURIComponent(shiftId)}/candidates`,
          signal
        )
      ),
  };
}
export type ShiftsCoverageClient = ReturnType<typeof createShiftsCoverageClient>;
