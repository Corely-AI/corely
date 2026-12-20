import { AuthClient, ApiClient, type TokenStorage } from "@corely/auth-client";
import { WebStorageAdapter } from "@corely/web-shared/lib/storage-adapter";
import { brand, openBukBase } from "./brand";
const get = (key: string) => Promise.resolve(localStorage.getItem(`openbuk:${key}`));
const set = (key: string, value: string | null) => {
  if (value) {
    localStorage.setItem(`openbuk:${key}`, value);
  } else {
    localStorage.removeItem(`openbuk:${key}`);
  }
  return Promise.resolve();
};
export const storage: TokenStorage = openBukBase
  ? new WebStorageAdapter()
  : {
      getAccessToken: () => get("access"),
      setAccessToken: (v) => set("access", v),
      getRefreshToken: () => get("refresh"),
      setRefreshToken: (v) => set("refresh", v),
      getActiveWorkspaceId: () => get("workspace"),
      setActiveWorkspaceId: (v) => set("workspace", v),
      clear: async () => {
        await Promise.all([set("access", null), set("refresh", null), set("workspace", null)]);
      },
    };
export const auth = new AuthClient({ apiUrl: brand.apiUrl, storage });
export const api = new ApiClient({
  apiUrl: brand.apiUrl,
  storage,
  authClient: auth,
  onAuthError: () => window.location.assign(`${openBukBase}/login`),
});
export class BookingPolicyError extends Error {}
export class PublicStudioUnavailableError extends Error {}

export async function publicApi<T>(
  slug: string,
  path: string,
  options?: RequestInit,
  apiUrl = brand.apiUrl
): Promise<T> {
  const response = await fetch(
    `${apiUrl}/w/${encodeURIComponent(slug)}/public/openbuk/${path}`,
    options
  );
  if (!response.ok) {
    if (response.status === 404 && path === "studio") {
      throw new PublicStudioUnavailableError("requestFailed");
    }
    if (response.status === 400 && path === "bookings") {
      const problem: { code?: unknown; detail?: unknown } | null = await response
        .json()
        .catch(() => null);
      if (problem?.code === "Booking:PolicyRejected" && typeof problem.detail === "string") {
        throw new BookingPolicyError(problem.detail);
      }
    }
    throw new Error(response.status === 409 ? "slotConflict" : "requestFailed");
  }
  return response.json() as Promise<T>;
}
export const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
