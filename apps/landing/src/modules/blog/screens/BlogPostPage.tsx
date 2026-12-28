import { useContext, useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { Seo } from "@/shared/seo/Seo";
import { JsonLd } from "@/shared/seo/JsonLd";
import { blogPostMetadata } from "../blog-metadata";
import { Container } from "@/shared/components/Container";
import { Button } from "@/shared/ui/button";
import { BlogResponseContext } from "../blog-response";
import { blogPostPath, blogPostSlug } from "../blog-permalink";
import { getLandingBlogPost, useBlogRequest } from "../cms-blog";

export function BlogPostPage() {
  const { pathname, search } = useLocation();
  const slug = blogPostSlug(pathname, search);
  const initial = useContext(BlogResponseContext);
  const { result, retry } = useBlogRequest(
    getLandingBlogPost,
    slug,
    initial && "slug" in initial && initial.slug === slug ? initial.result : undefined
  );
  const post = result.kind === "ready" ? result.data : null;
  const metadata = post ? blogPostMetadata(post) : null;
  const language = metadata?.language ?? "en";
  useEffect(() => {
    document.documentElement.lang = language;
    return () => {
      document.documentElement.lang = "en";
    };
  }, [language]);

  return (
    <section className="py-12 sm:py-16">
      <Seo
        {...(metadata?.meta ?? {
          title: "Corely Blog",
          description: "Corely posts and guides.",
          canonicalPath: slug ? blogPostPath(slug) : "/blog",
          type: "article",
          noIndex: true,
        })}
      />
      <Container>
        <div className="mx-auto max-w-3xl">
          <Link className="text-sm font-semibold underline" to="/blog">
            ← All blog posts
          </Link>
          {result.kind === "loading" && (
            <>
              <span className="sr-only" role="status">
                Loading article…
              </span>
              <div aria-hidden="true" className="mt-8 space-y-6 motion-safe:animate-pulse">
                <div className="h-12 w-4/5 rounded bg-muted" />
                <div className="space-y-3">
                  <div className="h-4 rounded bg-muted" />
                  <div className="h-4 w-4/5 rounded bg-muted" />
                  <div className="h-4 w-3/5 rounded bg-muted" />
                </div>
              </div>
            </>
          )}
          {result.kind === "error" && (
            <div className="mt-8 space-y-4">
              <h1 className="text-h1">
                {result.notFound ? "Article not found" : "Article unavailable"}
              </h1>
              {!result.notFound && (
                <Button variant="outline" onClick={retry}>
                  Try again
                </Button>
              )}
            </div>
          )}
          {post && (
            <article className="mt-8 space-y-6" lang={language}>
              {metadata && <JsonLd id="blog-post" data={metadata.structuredData} />}
              {language === "vi" && (
                <a className="text-sm font-semibold underline" href="/vi/so-tay">
                  ← Sổ tay chủ tiệm tại Đức
                </a>
              )}
              <h1 className="text-h1 break-words">{post.title}</h1>
              <div
                className="break-words leading-relaxed [&_a]:underline [&_blockquote]:border-l-4 [&_blockquote]:pl-4 [&_h1]:mt-8 [&_h1]:text-2xl [&_h1]:font-semibold [&_h2]:mt-8 [&_h2]:text-2xl [&_h2]:font-semibold [&_h3]:mt-6 [&_h3]:text-xl [&_h3]:font-semibold [&_img]:mt-6 [&_img]:h-auto [&_img]:max-w-full [&_img]:rounded-lg [&_img]:border [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:mt-4 [&_pre]:overflow-x-auto [&_ul]:list-disc [&_ul]:pl-6"
                dangerouslySetInnerHTML={{ __html: post.contentHtml }}
              />
            </article>
          )}
        </div>
      </Container>
    </section>
  );
}
