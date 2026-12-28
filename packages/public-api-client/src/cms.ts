import { request } from "@corely/api-client";
import { GetPublicCmsPostOutputSchema, ListPublicCmsPostsOutputSchema } from "@corely/contracts";
import { buildUrl, mergeHeaders } from "./request-utils";

export function createPublicCmsClient(baseUrl: string, clientHeaders?: HeadersInit) {
  return {
    async listBlogPosts(input: {
      q?: string;
      tag?: string;
      page?: number;
      pageSize?: number;
      workspaceSlug?: string | null;
      signal?: AbortSignal;
    }) {
      const url = buildUrl({
        baseUrl,
        path: "/public/cms/posts",
        params: { q: input.q, tag: input.tag, page: input.page, pageSize: input.pageSize },
        workspaceSlug: input.workspaceSlug,
      });
      const data = await request({
        url,
        headers: clientHeaders,
        credentials: "omit",
        signal: input.signal,
        // The retry delay cannot observe the caller's deadline.
        ...(input.signal ? { retry: { maxAttempts: 1 } } : {}),
      });
      return ListPublicCmsPostsOutputSchema.parse(data);
    },

    async getBlogPost(
      slug: string,
      workspaceSlug?: string | null,
      requestOptions?: { headers?: HeadersInit; signal?: AbortSignal }
    ) {
      const isDotSegment = slug === "." || slug === "..";
      const url = buildUrl({
        baseUrl,
        path: isDotSegment ? "/public/cms/post" : `/public/cms/posts/${encodeURIComponent(slug)}`,
        params: isDotSegment ? { slug } : undefined,
        workspaceSlug,
      });
      const data = await request({
        url,
        headers: mergeHeaders(clientHeaders, requestOptions?.headers),
        credentials: "omit",
        signal: requestOptions?.signal,
        ...(requestOptions?.signal ? { retry: { maxAttempts: 1 } } : {}),
      });
      return GetPublicCmsPostOutputSchema.parse(data);
    },

    async getPage(
      slug: string,
      workspaceSlug?: string | null,
      requestOptions?: { headers?: HeadersInit }
    ) {
      const url = buildUrl({
        baseUrl,
        path: `/public/pages/${slug}`,
        workspaceSlug,
      });
      const data = await request({
        url,
        headers: mergeHeaders(clientHeaders, requestOptions?.headers),
      });
      return GetPublicCmsPostOutputSchema.parse(data);
    },
  };
}
