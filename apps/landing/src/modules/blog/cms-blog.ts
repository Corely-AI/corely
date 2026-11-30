import { useEffect, useState } from "react";
import { buildPublicFileUrl, createPublicApiClient } from "@corely/public-api-client";

const workspaceSlug =
  import.meta.env.VITE_LANDING_CMS_WORKSPACE_SLUG?.trim() ||
  (import.meta.env.PROD ? "ha-corely" : undefined);
const baseUrl =
  import.meta.env.VITE_LANDING_CMS_API_URL?.trim() ||
  (import.meta.env.DEV ? "http://localhost:3000" : "https://api.corely.one");
const api = createPublicApiClient({ baseUrl });
const validWorkspaceSlug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function cmsWorkspace(): string {
  if (!workspaceSlug || !validWorkspaceSlug.test(workspaceSlug)) {
    throw new Error("The landing blog workspace is not configured.");
  }
  return workspaceSlug;
}

export const listLandingBlogPosts = (page: number) =>
  api.listBlogPosts({ workspaceSlug: cmsWorkspace(), page });

export async function getLandingBlogPost(slug: string) {
  if (!slug) {
    throw Object.assign(new Error("Post not found"), { status: 404 });
  }
  const { post } = await api.getBlogPost(slug, cmsWorkspace());
  // The CMS returns sanitized HTML. Resolve its relative document links on the API origin.
  const content = new DOMParser().parseFromString(post.contentHtml, "text/html");
  for (const image of content.querySelectorAll("img[src]")) {
    const match = image
      .getAttribute("src")
      ?.match(/^\/(?:api\/)?public\/documents\/files\/([^/?#]+)$/);
    if (match) {
      image.setAttribute("src", landingBlogImage(match[1]));
    }
    image.setAttribute("loading", "lazy");
  }
  return { ...post, contentHtml: content.body.innerHTML };
}

export const landingBlogImage = (fileId: string) =>
  buildPublicFileUrl(encodeURIComponent(fileId), { baseUrl });

type BlogRequest<T> =
  | { kind: "loading" }
  | { kind: "ready"; data: T }
  | { kind: "error"; notFound: boolean };

export function useBlogRequest<Key, Value>(load: (key: Key) => Promise<Value>, key: Key) {
  const [attempt, retry] = useState(0);
  const [settled, setSettled] = useState<{
    key: Key;
    attempt: number;
    result: BlogRequest<Value>;
  }>();

  useEffect(() => {
    let current = true;
    void Promise.resolve()
      .then(() => load(key))
      .then(
        (data) => {
          if (current) {
            setSettled({ key, attempt, result: { kind: "ready", data } });
          }
        },
        (error: unknown) => {
          if (current) {
            const notFound =
              typeof error === "object" &&
              error !== null &&
              "status" in error &&
              error.status === 404;
            setSettled({ key, attempt, result: { kind: "error", notFound } });
          }
        }
      );
    return () => {
      current = false;
    };
  }, [load, key, attempt]);

  const result: BlogRequest<Value> =
    settled?.key === key && settled?.attempt === attempt ? settled.result : { kind: "loading" };
  return { result, retry: () => retry((previous) => previous + 1) };
}
