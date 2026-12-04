import { CalendarDays, ContactRound, ListFilter } from "lucide-react";
import { Container } from "@/shared/components/Container";
import { buttonVariants } from "@/shared/ui/button";
import { Seo } from "@/shared/seo/Seo";
import { siteConfig } from "@/shared/lib/site";

const requestAccess = "mailto:hello@corely.one?subject=Corely%20CRM";
const capabilities = [
  {
    icon: ContactRound,
    title: "Know the relationship.",
    description:
      "Keep people, companies and accounts connected. Add notes, files and custom fields so the next conversation starts with context.",
    detail: "People · Companies · Notes & files",
  },
  {
    icon: CalendarDays,
    title: "Keep the next step visible.",
    description:
      "Turn a conversation into a call, meeting or task. Use activities, the calendar and sequences to organize follow-ups across your team.",
    detail: "Activities · Calendar · Sequences",
  },
  {
    icon: ListFilter,
    title: "Make the data useful.",
    description:
      "Bring records in with CSV import, resolve duplicates and find what you need with search. Save useful views and export the records you choose.",
    detail: "Import & export · Search · Saved views",
  },
];

function ProductScreenshot({
  name,
  alt,
  caption,
  priority = false,
}: {
  name: "pipeline" | "reports";
  alt: string;
  caption: string;
  priority?: boolean;
}) {
  return (
    <figure>
      <a
        href={`/crm/${name}.png`}
        target="_blank"
        rel="noopener noreferrer"
        className="block overflow-hidden rounded-xl border border-border bg-panel shadow-elevated focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
        aria-label={`Open full-size ${name} screenshot in a new tab`}
      >
        <img
          src={`/crm/${name}.png`}
          alt={alt}
          width={1800}
          height={name === "pipeline" ? 800 : 1060}
          loading={priority ? "eager" : "lazy"}
          fetchPriority={priority ? "high" : "auto"}
          decoding="async"
          className="h-auto w-full"
        />
      </a>
      <figcaption className="mt-4 flex flex-wrap justify-between gap-2 text-sm text-muted-foreground">
        <span>{caption}</span>
        <span>Example workspace · Select image to enlarge</span>
      </figcaption>
    </figure>
  );
}

export function CrmPage() {
  return (
    <>
      <Seo
        title="Corely CRM — Customer context. Clear next steps."
        description="Meet Corely CRM: connected customer records, flexible deal pipelines, follow-ups and reporting. Explore real product screenshots and request access."
        canonicalPath="/crm"
        ogImage={new URL("/crm/pipeline.png", siteConfig.siteUrl).toString()}
      />

      <section className="pb-12 pt-12 md:pb-20 md:pt-20" aria-labelledby="crm-title">
        <Container>
          <div className="grid gap-8 lg:grid-cols-[1.2fr_1fr] lg:items-end lg:gap-16">
            <div>
              <p className="mb-5 text-sm font-semibold uppercase tracking-[0.18em] text-foreground">
                Corely CRM
              </p>
              <h1
                id="crm-title"
                className="max-w-[16ch] text-4xl font-semibold leading-[1.08] tracking-tight sm:text-5xl lg:text-6xl"
              >
                Customer context.
                <br />
                Clear next steps.
              </h1>
            </div>
            <div className="space-y-6">
              <p className="max-w-xl text-lg leading-relaxed text-muted-foreground">
                Bring your customer relationships, deals and follow-ups into one connected
                workspace. Know where each opportunity stands and what needs to happen next.
              </p>
              <div className="flex flex-wrap gap-3">
                <a
                  className={buttonVariants({ variant: "accent", size: "lg" })}
                  href={requestAccess}
                >
                  Request CRM access
                </a>
                <a className={buttonVariants({ variant: "outline", size: "lg" })} href="#pipelines">
                  Explore the features
                </a>
              </div>
            </div>
          </div>
          <div className="mt-10 rounded-2xl bg-accent/10 p-3 sm:mt-14 sm:p-6">
            <ProductScreenshot
              name="pipeline"
              priority
              alt="Corely CRM deal board with a New business pipeline, Discovery, Qualified and Proposal stages, and six example customer opportunities."
              caption="A shared view of the opportunities ahead."
            />
          </div>
        </Container>
      </section>

      <section
        id="pipelines"
        className="scroll-mt-24 border-y border-border bg-panel/70 py-14 md:py-20"
        aria-labelledby="pipeline-title"
      >
        <Container>
          <div className="grid gap-8 lg:grid-cols-2 lg:gap-20">
            <div>
              <p className="mb-4 text-sm font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                Your process, in view
              </p>
              <h2 id="pipeline-title" className="text-h2">
                A pipeline that fits
                <br className="hidden sm:block" /> the way you sell.
              </h2>
            </div>
            <div className="space-y-5 text-base leading-relaxed text-muted-foreground">
              <p>
                New business and renewals do not have to share the same process. Create multiple
                pipelines, name your stages and move deals forward on the board.
              </p>
              <p>
                Switch to a table for a closer look. Filter and sort your opportunities, save a view
                for later, and keep deal values visible by currency.
              </p>
            </div>
          </div>
          <div className="mt-12 grid gap-10 md:grid-cols-3">
            {capabilities.map(({ icon: Icon, title, description, detail }) => (
              <article key={title} className="border-t border-border pt-6">
                <Icon className="mb-5 h-6 w-6 text-accent" aria-hidden="true" />
                <h3 className="mb-3 text-xl font-semibold">{title}</h3>
                <p className="text-base leading-relaxed text-muted-foreground">{description}</p>
                <p className="mt-5 text-sm font-medium">{detail}</p>
              </article>
            ))}
          </div>
        </Container>
      </section>

      <section className="py-14 md:py-20" aria-labelledby="report-title">
        <Container>
          <div className="mb-10 grid gap-6 lg:grid-cols-2 lg:gap-20">
            <div>
              <p className="mb-4 text-sm font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                From overview to action
              </p>
              <h2 id="report-title" className="text-h2">
                See what moved.
                <br />
                Decide what comes next.
              </h2>
            </div>
            <p className="text-base leading-relaxed text-muted-foreground lg:self-end">
              Review open opportunities and won or lost deals. See amounts by currency and identify
              deals that need attention. Review a proposed follow-up before applying it, with manual
              workflows available when AI is not enabled.
            </p>
          </div>
          <ProductScreenshot
            name="reports"
            alt="Corely CRM operational report showing open deal counts, amounts grouped by currency and stage distribution."
            caption="Operational reporting, with the next action close by."
          />
        </Container>
      </section>

      <section className="border-t border-border py-14 md:py-20" aria-labelledby="questions-title">
        <Container className="grid gap-8 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20">
          <h2 id="questions-title" className="text-h2">
            A little more clarity.
          </h2>
          <div className="divide-y divide-border border-y border-border">
            {[
              [
                "Do I need to use the finance apps?",
                "No. Start with CRM and add other Corely apps when your work calls for them. Accounting is not a prerequisite for managing relationships and opportunities.",
              ],
              [
                "Does CRM work without AI?",
                "Yes. Manage records, move deals and plan activities manually. AI assistance is optional; proposed changes can be reviewed before they are applied.",
              ],
              [
                "How do we get started?",
                "Request access and tell us about your team, sales process and existing data. We will discuss the setup, integrations and features you need before rollout.",
              ],
            ].map(([question, answer]) => (
              <details key={question} className="group py-5">
                <summary className="cursor-pointer rounded-sm text-base font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">
                  {question}
                </summary>
                <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground">
                  {answer}
                </p>
              </details>
            ))}
          </div>
        </Container>
      </section>

      <section className="pb-16 md:pb-24" aria-labelledby="crm-access-title">
        <Container>
          <div className="rounded-3xl bg-primary p-6 text-primary-foreground sm:p-8 md:p-14">
            <div className="grid gap-8 lg:grid-cols-[1fr_auto] lg:items-center">
              <div>
                <h2 id="crm-access-title" className="text-h2">
                  Make room for better relationships.
                </h2>
                <p className="mt-4 max-w-2xl text-base leading-relaxed opacity-80">
                  Start with your customer workflow. Build a connected workspace around it.
                </p>
              </div>
              <a className={buttonVariants({ variant: "accent", size: "lg" })} href={requestAccess}>
                Request CRM access
              </a>
            </div>
          </div>
        </Container>
      </section>
    </>
  );
}
