import { renderPage } from "./entry-server";
import { blogPostMetadata } from "./modules/blog/blog-metadata";
import { blogPostPath, blogPostSlug } from "./modules/blog/blog-permalink";
import { blogPageNumber, blogPagePath, type BlogResponse } from "./modules/blog/blog-response";
import { getLandingBlogPost, listLandingBlogPosts } from "./modules/blog/cms-blog";
import { cmsWorkspace, landingCms } from "./modules/blog/landing-cms";
import { escapeHtml } from "./modules/office/render-office-page";
import { siteConfig } from "./shared/lib/site";

// The API scales to zero and can take 20 seconds to start. Keep this below maxDuration in vercel.json.
const cmsTimeoutMs = 25_000;

function cmsNotFound(error: unknown) {
  return typeof error === "object" && error !== null && "status" in error && error.status === 404;
}

export async function renderBlog(path: string) {
  const { pathname, search, searchParams } = new URL(path, siteConfig.siteUrl);
  const isList = pathname === "/blog";
  const page = blogPageNumber(searchParams);
  const slug = blogPostSlug(pathname, search);
  let status = 200;
  let blog: BlogResponse;
  try {
    const signal = AbortSignal.timeout(cmsTimeoutMs);
    if (isList) {
      const data = await listLandingBlogPosts(page, signal);
      if (page > 1 && data.items.length === 0) {
        status = 404;
      }
      blog = { page, result: { kind: "ready", data } };
    } else {
      blog = { slug, result: { kind: "ready", data: await getLandingBlogPost(slug, signal) } };
    }
  } catch (error) {
    status = !isList && cmsNotFound(error) ? 404 : 503;
    const result = { kind: "error", notFound: status === 404 } as const;
    blog = isList ? { page, result } : { slug, result };
  }

  const post =
    "slug" in blog && blog.result.kind === "ready" ? blogPostMetadata(blog.result.data) : null;
  const metadata = post?.meta ?? {
    title: isList
      ? "Corely Blog"
      : status === 404
        ? "Article not found | Corely Blog"
        : "Article unavailable | Corely Blog",
    description: "Corely updates and product notes.",
    canonicalPath: isList ? blogPagePath(page) : slug ? blogPostPath(slug) : "/blog",
    noIndex:
      status !== 200 ||
      ("page" in blog && blog.result.kind === "ready" && blog.result.data.items.length === 0),
  };
  return {
    status,
    html: renderPage(pathname + search, {
      blog,
      metadata,
      language: post?.language,
      structuredData: post?.structuredData,
    }),
  };
}

export async function renderSitemap(staticSitemap: string) {
  const entries = new Map<string, string>();
  const signal = AbortSignal.timeout(cmsTimeoutMs);
  let page = 1;
  let hasNextPage: boolean;
  do {
    const response = await landingCms.listBlogPosts({
      workspaceSlug: cmsWorkspace(),
      page,
      pageSize: 100,
      signal,
    });
    for (const post of response.items) {
      const location = new URL(blogPostPath(post.slug), siteConfig.siteUrl);
      entries.set(location.href, post.updatedAt);
    }
    hasNextPage = response.pageInfo.hasNextPage;
    page++;
    if (entries.size > 49000 || page > 500 || (hasNextPage && response.items.length === 0)) {
      throw new Error(
        "The blog sitemap exceeds the supported sitemap size or has invalid pagination."
      );
    }
  } while (hasNextPage);
  const articles = [...entries].map(
    ([url, modified]) =>
      `  <url><loc>${escapeHtml(url)}</loc><lastmod>${escapeHtml(modified)}</lastmod></url>`
  );
  return staticSitemap.replace("</urlset>", articles.join("\n") + "\n</urlset>");
}
