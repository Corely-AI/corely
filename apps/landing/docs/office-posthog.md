# Optional PostHog analytics for the landing site

This guide covers consent, the Corely Office events and local checks. The [signup funnel guide](../../../docs/signup-funnel.md) covers the homepage-to-signup events, the handover to the app and the funnel dashboard.

## Owner checklist before activation

1. Confirm the project in **PostHog EU Cloud** and copy its **public project token** (`phc_…`). The token format does not encode the project region. Verify in the EU project settings that the token belongs to that project. An existing US project needs a separate migration decision. [PostHog API hosts](https://posthog.com/docs/api)
2. Verify that Corely has a signed PostHog data processing agreement. Review the controller identity, contact and transfer disclosures with the owner against that agreement. PostHog offers a DPA in Organization → Legal documents, including on the free plan. [GDPR Articles 13 and 28](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng) · [PostHog DPA instructions](https://posthog.com/docs/privacy#how-do-i-get-a-signed-dpa)
3. Check the consent choices and linked analytics notice in English, German and Vietnamese. The notice describes the Corely Landing project’s three-month event retention, monthly cleanup and IP discard setting. Update the notice if those project settings change. Keep session replay, autocapture, heatmaps, Web Vitals capture and surveys off. [PostHog data storage and backups](https://posthog.com/docs/privacy/data-storage)
4. Set `VITE_LANDING_POSTHOG_EU_PROJECT_TOKEN` to the verified EU **public** token and `VITE_LANDING_POSTHOG_HOST=https://eu.i.posthog.com` on the landing project. The web app uses the same three values for the signup events. After review, set `VITE_LANDING_POSTHOG_APPROVED=true`. These values are build settings. Keep personal API keys, service credentials and account exports out of Git and browser configuration. The generic `VITE_POSTHOG_KEY` and `VITE_POSTHOG_HOST` settings are no longer used by any client.
5. After a separately approved release, open the EU project and verify the dashboard against the approved event list. Check the staged behavior before activation and use the intercepted local test below for synthetic interactions. Keep any historical events collected by the old generic provider separate when comparing periods. Return the landing approval setting to `false` and follow the normal release workflow if analytics needs to be disabled.

The PostHog browser SDK is pinned by the workspace lockfile at `1.335.2`. This client uses the no-external bundle, disables remote settings and automatic capture, and sends individual beacon requests. It keeps SDK state in memory and uses a random tab-only identifier to relate consented steps across pages on the same origin. The preference is a separate accepted/declined value in local storage. Its key gained a `-v2` suffix when the purpose grew to include signup: an earlier acceptance is asked again. An earlier decline still applies, including one made in a tab that still runs the earlier release. A later Office-only acceptance in such a tab is asked again. A decline is stored under both keys, so a rollback keeps it. After a choice nothing floats over the page. **Analytics preferences** stays in every footer, so withdrawing is as easy as allowing. Withdrawing clears the tab identifier and resets the current SDK state. A request already handed to the browser before withdrawal may finish. [PostHog JavaScript SDK security guide](https://posthog.com/docs/libraries/js/security)

Actions taken before the SDK is ready and requests blocked by the browser are discarded. The dashboard represents consented activity that reached the EU project.

## Event contract and dashboards

| Event                   | When it is sent                                                                                                                  |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `homepage_view`         | The homepage is in the foreground after consent, once per visit and page load.                                                   |
| `signup_cta_click`      | A Create account link is clicked after consent. `placement` names the link.                                                      |
| `office_promo_view`     | Homepage hero promotion is at least 60% visible in the foreground after consent, once per visit and page load.                   |
| `office_promo_click`    | A consented homepage Office link is clicked. Filter `placement` to distinguish `hero`, `nav` and `footer`.                       |
| `office_detail_view`    | A localized Office page is visible in the foreground after consent, once per visit and page load. This includes direct arrivals. |
| `office_contact_start`  | A tagged contact entry point is used after consent.                                                                              |
| `office_email_click`    | A tagged email link is clicked after consent.                                                                                    |
| `office_whatsapp_click` | A tagged WhatsApp link is clicked after consent.                                                                                 |

The only custom properties are allowlisted `locale`, `placement` and `offer`. The client rebuilds the final payload, so URL, referrer, destination and input fields supplied by the page or SDK are excluded. The protocol payload also carries an event UUID, timestamp, public token, random tab identifier and flags that disable person profiles and GeoIP enrichment. `office_inquiry_accepted` is reserved for a future server-confirmed submission.

- **Homepage hero funnel** — Step 1 `office_promo_view` with `placement=hero`; step 2 `office_promo_click` with `placement=hero`. Report `placement=nav` and `placement=footer` separately. The hero impression requires an active Office slide and a visible link.
- **Office contact funnel** — Step 1 `office_detail_view`; step 2 either `office_email_click` or `office_whatsapp_click`. Use a PostHog action with either event as its match rule for that step. Keep the two event counts visible alongside it. Do not require a homepage event so direct Office arrivals are included. Segment by `locale` when volume supports comparison. The random identifier relates steps in the same tab, so links opened in a different tab may not join to the previous step. Email and WhatsApp clicks measure intent. Confirm inquiries and paid pilots from business records.

Future guide proposals only — `guide_calculator_used`, `guide_template_copied`, and `guide_office_click`, with an allowlisted guide ID and locale. Keep calculator inputs, copied text and contact destinations out of those events.

## Verify locally with intercepted POSTs

Build and serve the unconfigured and synthetic EU variants on loopback. Keep the two preview processes running while Playwright runs. These are local-only builds. The synthetic variant is for the intercepted browser suite.

```sh
VITE_LANDING_POSTHOG_APPROVED=false VITE_LANDING_POSTHOG_EU_PROJECT_TOKEN='' pnpm --filter @corely/landing build
pnpm --filter @corely/landing preview --host 127.0.0.1 --port 4181 --strictPort
```

```sh
VITE_LANDING_POSTHOG_APPROVED=true VITE_LANDING_POSTHOG_HOST=https://eu.i.posthog.com \
  VITE_LANDING_POSTHOG_EU_PROJECT_TOKEN=phc_OnlySyntheticLandingTestingKey01 \
  pnpm --filter @corely/landing exec vite build --outDir /tmp/corely-posthog-enabled --emptyOutDir
pnpm --filter @corely/landing exec vite preview --outDir /tmp/corely-posthog-enabled --host 127.0.0.1 --port 4186 --strictPort
```

```sh
pnpm --dir apps/landing exec vitest run src/shared/lib/landing-analytics.test.ts
BASE_URL=http://127.0.0.1:4186 LANDING_ANALYTICS_OFF_URL=http://127.0.0.1:4181 \
  pnpm --dir apps/e2e exec playwright test --config playwright.landing-analytics.config.ts
```

The browser tests intercept all external requests, including PostHog, and validate the event bodies and beacon transport. They exercise the linked privacy details before consent, decline, accept, revocation during lazy loading and after initialization, navigation, reload, unavailable configuration and blocked ingestion. The [Search Console checks](google-search-console.md#run-the-checks) run independently with analytics disabled.
