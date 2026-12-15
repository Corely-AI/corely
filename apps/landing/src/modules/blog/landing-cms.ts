import { buildPublicFileUrl, createPublicApiClient } from "@corely/public-api-client";

const workspaceSlug =
  import.meta.env.VITE_LANDING_CMS_WORKSPACE_SLUG?.trim() ||
  (import.meta.env.PROD ? "ha-corely" : undefined);
const baseUrl =
  import.meta.env.VITE_LANDING_CMS_API_URL?.trim() ||
  (import.meta.env.DEV ? "http://localhost:3000" : "https://api.corely.one");

export const landingCms = createPublicApiClient({ baseUrl });
export const vietnameseHandbookTag = "so-tay-chu-tiem-vi";

export function cmsWorkspace(): string {
  if (!workspaceSlug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(workspaceSlug)) {
    throw new Error("The landing blog workspace is not configured.");
  }
  return workspaceSlug;
}

export const landingBlogImage = (fileId: string) =>
  buildPublicFileUrl(encodeURIComponent(fileId), { baseUrl });
