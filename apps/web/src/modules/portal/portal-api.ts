import { request, type RequestOptions } from "@corely/api-client";
import { defaultApiBaseUrl } from "@corely/web-shared/lib/api-base-url";

/** Portal calls name the workspace in the path. They never use the staff session or workspace. */
export function portalApiRequest<T = unknown>(
  workspaceSlug: string,
  { url, ...options }: RequestOptions
): Promise<T> {
  const workspacePath = `/w/${encodeURIComponent(workspaceSlug)}`;
  return request<T>({
    ...options,
    url: defaultApiBaseUrl.replace(/\/$/, "") + workspacePath + url,
  });
}
