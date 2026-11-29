import { Seo } from "@/shared/seo/Seo";
import { Container } from "@/shared/components/Container";

export function TermsPage() {
  return (
    <>
      <Seo
        title="Corely Terms of Service"
        description="Terms for using the public Corely website, guides, and product previews."
        canonicalPath="/terms"
        noIndex
      />
      <section className="py-16">
        <Container>
          <article className="max-w-3xl space-y-8">
            <h1 className="text-h1">Terms of Service</h1>
            <p className="text-body text-muted-foreground">
              These terms cover the public Corely website, including its guides and product
              previews. Access to hosted apps, paid setup, and support is governed by the terms
              agreed for those services.
            </p>

            <section className="space-y-2">
              <h2 className="text-xl font-semibold">Using the website</h2>
              <p className="text-body text-muted-foreground">
                Use the website lawfully and respect other people’s rights. Do not interfere with
                the site, attempt to access restricted areas, or use it to distribute harmful
                content.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-xl font-semibold">Guides and previews</h2>
              <p className="text-body text-muted-foreground">
                Guides and product previews are for general information. Examples are illustrative,
                and features or availability may change. Confirm the features and service terms you
                need before making a purchase or rollout decision.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-xl font-semibold">Software licensing</h2>
              <p className="text-body text-muted-foreground">
                Corely Community source code is available under the{" "}
                <a
                  className="font-medium text-foreground underline"
                  href="https://github.com/Corely-AI/corely/blob/development/LICENSE"
                >
                  GNU Affero General Public License v3.0 only
                </a>
                , except where a different license is indicated. Separately distributed commercial
                components have their own license terms.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-xl font-semibold">Contact</h2>
              <p className="text-body text-muted-foreground">
                For questions about these terms, email{" "}
                <a className="font-medium text-foreground underline" href="mailto:hi@corely.one">
                  hi@corely.one
                </a>
                . Your rights under applicable law continue to apply.
              </p>
            </section>
          </article>
        </Container>
      </section>
    </>
  );
}
