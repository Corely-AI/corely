import { createContext } from "react";
import type { GetPublicCmsPostOutput, ListPublicCmsPostsOutput } from "@corely/contracts";

export type BlogResult<Value> =
  | { kind: "loading" }
  | { kind: "ready"; data: Value }
  | { kind: "error"; notFound: boolean };

export type BlogResponse =
  | { page: number; result: BlogResult<ListPublicCmsPostsOutput> }
  | { slug: string; result: BlogResult<GetPublicCmsPostOutput["post"]> };

export const BlogResponseContext = createContext<BlogResponse | null>(null);

export function blogPageNumber(search: URLSearchParams) {
  const page = Number(search.get("page"));
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

export const blogPagePath = (page: number) => (page === 1 ? "/blog" : `/blog?page=${page}`);
