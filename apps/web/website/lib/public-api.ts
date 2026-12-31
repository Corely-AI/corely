import {
  createPublicApiClient,
  resolvePublicApiBaseUrl as resolveSharedBaseUrl,
  buildPublicFileUrl as buildSharedFileUrl,
} from "@corely/public-api-client";

export function resolvePublicApiBaseUrl() {
  const configured = process.env.NEXT_PUBLIC_WEBSITE_API_BASE_URL;
  return resolveSharedBaseUrl(configured || "https://api.corely.one");
}

export const publicApi = createPublicApiClient({ baseUrl: resolvePublicApiBaseUrl() });

export const buildPublicFileUrl = (fileId: string) =>
  buildSharedFileUrl(fileId, { baseUrl: resolvePublicApiBaseUrl() });
