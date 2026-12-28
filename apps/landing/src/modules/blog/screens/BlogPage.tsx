import { useContext } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Seo } from "@/shared/seo/Seo";
import { Container } from "@/shared/components/Container";
import { Button, buttonVariants } from "@/shared/ui/button";
import { BlogResponseContext, blogPageNumber, blogPagePath } from "../blog-response";
import { blogPostPath } from "../blog-permalink";
import { landingBlogImage, listLandingBlogPosts, useBlogRequest } from "../cms-blog";

export function BlogPage() {
  const [query] = useSearchParams();
  const page = blogPageNumber(query);
  const initial = useContext(BlogResponseContext);
  const { result, retry } = useBlogRequest(
    listLandingBlogPosts,
    page,
    initial && "page" in initial && initial.page === page ? initial.result : undefined
  );
  return (
    <>
      <Seo
        title="Corely Blog"
        description="Corely updates and product notes."
        canonicalPath={blogPagePath(page)}
        noIndex={result.kind !== "ready" || result.data.items.length === 0}
      />
      <section className="py-16">
        <Container>
          <h1 className="text-h1">Corely blog</h1>
          {result.kind === "loading" && (
            <>
              <span className="sr-only" role="status">
                Loading postsâ€¦
              </span>
              <div
                aria-hidden="true"
                className="mt-8 grid gap-6 motion-safe:animate-pulse sm:grid-cols-2 lg:grid-cols-3"
              >
                <div className="overflow-hidden rounded-lg border bg-card">
                  <div className="aspect-video bg-muted" />
                  <div className="space-y-3 p-6">
                    <div className="h-6 w-4/5 rounded bg-muted" />
                    <div className="h-4 w-2/3 rounded bg-muted" />
                  </div>
                </div>
              </div>
            </>
          )}
          {result.kind === "error" && (
            <div className="mt-6 space-y-4">
              <p role="alert">The blog is unavailable right now.</p>
              <Button variant="outline" onClick={retry}>
                Try again
              </Button>
            </div>
          )}
          {result.kind === "ready" && (
            <>
              {result.data.items.length === 0 && <p className="mt-6">No posts on this page.</p>}
              <ul className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {result.data.items.map((post) => (
                  <li key={post.id} className="overflow-hidden rounded-lg border bg-card">
                    <Link
                      className="block h-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
                      to={blogPostPath(post.slug)}
                    >
                      {post.coverImageFileId && (
                        <img
                          className="aspect-video w-full border-b object-cover"
                          src={landingBlogImage(post.coverImageFileId)}
                          alt=""
                          loading="lazy"
                        />
                      )}
                      <div className="space-y-2 p-6">
                        <h2 className="text-xl font-semibold">{post.title}</h2>
                        {post.excerpt && <p className="text-muted-foreground">{post.excerpt}</p>}
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
              {(page > 1 || result.data.pageInfo.hasNextPage) && (
                <nav aria-label="Blog pages" className="mt-8 flex gap-3">
                  {page > 1 && (
                    <Link
                      className={buttonVariants({ variant: "outline" })}
                      to={blogPagePath(page - 1)}
                    >
                      Previous
                    </Link>
                  )}
                  {result.data.pageInfo.hasNextPage && (
                    <Link
                      className={buttonVariants({ variant: "outline" })}
                      to={blogPagePath(page + 1)}
                    >
                      Next
                    </Link>
                  )}
                </nav>
              )}
            </>
          )}
        </Container>
      </section>
    </>
  );
}
