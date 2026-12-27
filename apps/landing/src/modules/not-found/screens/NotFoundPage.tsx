import { Seo } from "@/shared/seo/Seo";
import { pageMetadata } from "@/shared/seo/pages";
import { Container } from "@/shared/components/Container";
import { buttonVariants } from "@/shared/ui/button";

export function NotFoundPage() {
  return (
    <>
      <Seo {...pageMetadata["/404"]} />
      <section className="py-24">
        <Container>
          <div className="space-y-6 text-center">
            <div className="text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">
              404
            </div>
            <h1 className="text-h1">This page does not exist.</h1>
            <p className="text-body text-muted-foreground">
              The link might be broken or the page has moved. Use the navigation or head back to the
              homepage.
            </p>
            <a className={buttonVariants({ variant: "accent", size: "lg" })} href="/">
              Back to home
            </a>
          </div>
        </Container>
      </section>
    </>
  );
}
