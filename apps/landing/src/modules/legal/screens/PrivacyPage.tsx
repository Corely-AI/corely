import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { Seo } from "@/shared/seo/Seo";
import { Container } from "@/shared/components/Container";
import {
  officeAnalyticsNoticeId,
  officeAnalyticsNoticeLocale,
} from "@/shared/lib/analytics-preferences";
import { officeAnalyticsCopy } from "../office-analytics-copy";

export function PrivacyPage() {
  const { hash, search } = useLocation();
  const analyticsLocale = officeAnalyticsNoticeLocale(new URLSearchParams(search).get("lang"));
  const analytics = officeAnalyticsCopy[analyticsLocale];
  const analyticsHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (hash === `#${officeAnalyticsNoticeId}`) {
      analyticsHeading.current?.focus({ preventScroll: true });
      analyticsHeading.current?.scrollIntoView({ block: "start" });
    }
  }, [hash]);

  return (
    <>
      <Seo
        title="Corely Privacy Policy"
        description="How the Corely website handles contact details, workflow briefs, and website usage data."
        canonicalPath="/privacy"
        noIndex
      />
      <section className="py-16">
        <Container>
          <article className="max-w-3xl space-y-8">
            <h1 className="text-h1">Privacy Policy</h1>
            <p className="text-body text-muted-foreground">
              This policy covers Corely’s public marketing website and messages you send to the
              website’s contact address.
            </p>

            <section className="space-y-2">
              <h2 className="text-xl font-semibold">Signup counters</h2>
              <p className="text-body text-muted-foreground">
                We count homepage visits, Booking previews and signup clicks to check whether the
                signup flow works. Our app also counts form views, attempts, errors and
                confirmations. These counters send only the surface and step to Corely, without form
                contents, cookies or visitor identifiers. We do not link visits across pages. Your
                browser can disable these counters with Do Not Track or Global Privacy Control.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-xl font-semibold">Email, WhatsApp and workflow briefs</h2>
              <p className="text-body text-muted-foreground">
                If you email Corely, we use your email address and the information you share to
                respond and follow up on your request. The workflow brief is generated in your
                browser and saved to your device. You choose whether to share it.
              </p>
              <p className="text-body text-muted-foreground">
                If you message Corely Office on WhatsApp, we use your phone number, name and message
                to respond to your request. WhatsApp is operated by Meta, which processes those
                messages under its own terms and privacy policy.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-xl font-semibold">Website hosting</h2>
              <p className="text-body text-muted-foreground">
                Our hosting provider may log technical details such as your IP address, browser, and
                requested page to deliver the site, troubleshoot problems, and prevent abuse.
              </p>
              <p className="text-body text-muted-foreground">
                The site requests fonts from Google Fonts. External sites such as GitHub handle
                information under their own privacy policies.
              </p>
            </section>

            <section className="space-y-2" lang={analyticsLocale}>
              <h2
                className="scroll-mt-24 text-xl font-semibold"
                id={officeAnalyticsNoticeId}
                ref={analyticsHeading}
                tabIndex={-1}
              >
                {analytics.heading}
              </h2>
              {[
                analytics.purpose,
                analytics.data,
                analytics.retention,
                analytics.choice,
                analytics.basis,
              ].map((paragraph) => (
                <p className="text-body text-muted-foreground" key={paragraph}>
                  {paragraph}
                </p>
              ))}
            </section>

            <section className="space-y-2">
              <h2 className="text-xl font-semibold">Retention and your choices</h2>
              <p className="text-body text-muted-foreground">
                How long information is kept depends on why it was collected, any ongoing
                correspondence, and applicable legal obligations. Depending on where you live, you
                may have rights to access, correct, or delete personal information, or to object to
                certain uses. You may also have the right to contact your local data protection
                authority.
              </p>
              <p className="text-body text-muted-foreground">
                To ask a privacy question or exercise a right, email{" "}
                <a className="font-medium text-foreground underline" href="mailto:hi@corely.one">
                  hi@corely.one
                </a>
                .
              </p>
            </section>
          </article>
        </Container>
      </section>
    </>
  );
}
