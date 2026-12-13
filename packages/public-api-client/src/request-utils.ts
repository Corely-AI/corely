type QueryValue = string | number | boolean | undefined | null;

const withQuery = (baseUrl: string, params?: Record<string, QueryValue>): string => {
  if (!params) {
    return baseUrl;
  }
  const searchParams = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null) {
      return;
    }
    searchParams.set(key, String(value));
  });
  const query = searchParams.toString();
  if (!query) {
    return baseUrl;
  }
  return `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}${query}`;
};

const toHeaderRecord = (headers?: HeadersInit): Record<string, string> => {
  if (!headers) {
    return {};
  }
  if (headers instanceof Headers) {
    const entries: Record<string, string> = {};
    headers.forEach((value, key) => {
      entries[key] = value;
    });
    return entries;
  }
  if (Array.isArray(headers)) {
    return Object.fromEntries(headers);
  }
  return headers as Record<string, string>;
};

export const mergeHeaders = (
  base?: HeadersInit,
  override?: HeadersInit
): HeadersInit | undefined => {
  const merged = {
    ...toHeaderRecord(base),
    ...toHeaderRecord(override),
  };
  if (Object.keys(merged).length === 0) {
    return undefined;
  }
  return merged;
};

export const buildUrl = (input: {
  baseUrl: string;
  path: string;
  params?: Record<string, QueryValue>;
  workspaceSlug?: string | null;
}) => {
  const prefix = input.workspaceSlug ? `/w/${input.workspaceSlug}` : "";
  const normalizedBase = input.baseUrl.replace(/\/$/, "");
  return withQuery(`${normalizedBase}${prefix}${input.path}`, input.params);
};

export const resolvePublicApiBaseUrl = (baseUrl?: string) => {
  const env = typeof process === "undefined" ? undefined : process.env;
  return (
    baseUrl ||
    env?.CORELY_API_BASE_URL ||
    env?.PUBLIC_API_BASE_URL ||
    env?.NEXT_PUBLIC_API_BASE_URL ||
    "http://localhost:3000"
  );
};

export const buildPublicFileUrl = (fileId: string, options?: { baseUrl?: string }) =>
  `${resolvePublicApiBaseUrl(options?.baseUrl).replace(/\/$/, "")}/public/documents/files/${fileId}`;
