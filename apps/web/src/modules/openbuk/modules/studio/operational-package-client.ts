import type { ApiClient } from "@corely/auth-client";
import { OperationalPackageSchema } from "@corely/contracts";

export async function readOperationalPackage(
  client: Pick<ApiClient, "request">,
  workspaceId: string,
  signal: AbortSignal
) {
  const path = "/workspaces/" + encodeURIComponent(workspaceId) + "/config";
  const result = await client.request<{
    workspaceId?: unknown;
    operationalPackage?: unknown;
    currentUser?: { isWorkspaceAdmin?: unknown };
  }>(
    path + "?scope=web&packageId=internal-operations",
    { headers: { "X-Workspace-Id": workspaceId } },
    { workspaceScope: "none", signal }
  );
  if (result.workspaceId !== workspaceId) {
    throw new Error("The operational package belongs to a different workspace");
  }
  return {
    configuration: OperationalPackageSchema.parse(result.operationalPackage),
    isWorkspaceAdmin: result.currentUser?.isWorkspaceAdmin === true,
  };
}
