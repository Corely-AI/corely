import { useEffect, useState } from "react";
import type { BlogResult } from "./blog-response";
import { cmsWorkspace, landingBlogImage, landingCms } from "./landing-cms";

export { landingBlogImage } from "./landing-cms";

export const listLandingBlogPosts = (page: number, signal?: AbortSignal) =>
  landingCms.listBlogPosts({
    workspaceSlug: cmsWorkspace(),
    page,
    signal,
  });

export async function getLandingBlogPost(slug: string, signal?: AbortSignal) {
  if (!slug) {
    throw Object.assign(new Error("Post not found"), { status: 404 });
  }
  const { post } = await landingCms.getBlogPost(slug, cmsWorkspace(), {
    signal,
  });
  // The public CMS serializes sanitized HTML with double-quoted image attributes.
  // Resolve only the CMS document paths so external URLs and article markup stay intact.
  const contentHtml = post.contentHtml.replace(
    /(<img\b[^>]*?\ssrc=")\/(?:api\/)?public\/documents\/files\/([^"/?#]+)"/gi,
    (_attribute, prefix: string, fileId: string) => `${prefix}${landingBlogImage(fileId)}"`
  );
  return { ...post, contentHtml: contentHtml.replace(/<(\/?)h1(?=[\s>])/gi, "<$1h2") };
}

export function useBlogRequest<Key, Value>(
  load: (key: Key) => Promise<Value>,
  key: Key,
  initial?: BlogResult<Value>
) {
  const [attempt, retry] = useState(0);
  const [settled, setSettled] = useState<{
    key: Key;
    attempt: number;
    result: BlogResult<Value>;
  }>();

  useEffect(() => {
    if (initial && attempt === 0) {
      return;
    }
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
  }, [load, key, attempt, initial]);

  const result: BlogResult<Value> =
    settled?.key === key && settled?.attempt === attempt
      ? settled.result
      : attempt === 0 && initial
        ? initial
        : { kind: "loading" };
  return { result, retry: () => retry((previous) => previous + 1) };
}
