# Signup funnel

Two independent measurements cover the path from corely.one to a new account.

| Source                      | Answers                                            | Limits                                           |
| --------------------------- | -------------------------------------------------- | ------------------------------------------------ |
| Consented PostHog events    | Where one visit drops off, by placement and locale | Only visitors who allow analytics                |
| First-party counters        | How often each step happens overall                | Anonymous, cannot be joined into visits          |
| `identity.sign_up` in audit | How many accounts were created                     | Server-side truth, no information about the path |

## Consented PostHog funnel

| Step | Event               | Site    | Sent when                                                | Properties                |
| ---- | ------------------- | ------- | -------------------------------------------------------- | ------------------------- |
| 1    | `homepage_view`     | Landing | Homepage in the foreground, once per visit and page load | `locale`                  |
| 2    | `signup_cta_click`  | Landing | A Create account link is clicked                         | `locale`, `placement`     |
| 3    | `signup_form_view`  | App     | The signup form opens                                    | `locale`, `src`           |
| 4    | `signup_form_start` | App     | First input in the form                                  | `locale`, `src`           |
| 5    | `signup_submit`     | App     | The form passes local checks and is sent                 | `locale`, `src`           |
| 6    | `signup_completed`  | App     | The account exists and the session has loaded            | `locale`, `src`           |
| –    | `signup_error`      | App     | An attempt fails                                         | `locale`, `src`, `reason` |

`placement` and `src` use the same values: `header`, `hero`, `coach`, `team_size`, `closing` and `footer`. `reason` is `validation`, `email_taken`, `network` or `other`. Never add names, emails, URLs, error text or account identifiers.

Create account links open `/auth/signup` directly. After consent, the click adds the landing tab's random visit ID as a `#visit=` fragment, which browsers do not send to servers or in referrers. The app removes it from the address bar before the router starts and keeps it in memory. It accepts the visit only when the browser reports that the visitor came from `https://corely.one/`, so a shared or made-up link is not measured. This trusts every page on that origin, including the proxied `/web`, `/vi/nails` and `/docs` pages, which already share its stored consent. None of them may add a `#visit=` fragment. A reload or a new tab ends measurement in the app. Without a visit ID the app sends nothing to PostHog. The app does not load the PostHog SDK, so automatic capture and session replay cannot be turned on from the PostHog project settings.

### Configure

Set the same values for the landing and web builds. Analytics stays off unless all three are valid. Follow the [owner checklist](../apps/landing/docs/office-posthog.md#owner-checklist-before-activation) first.

```sh
VITE_LANDING_POSTHOG_APPROVED=true
VITE_LANDING_POSTHOG_HOST=https://eu.i.posthog.com
VITE_LANDING_POSTHOG_EU_PROJECT_TOKEN=phc_…
```

Remove `VITE_POSTHOG_KEY` and `VITE_POSTHOG_HOST` from the web project. They belonged to the generic provider and are no longer read.

### Dashboard

Create these insights in the EU project. Use a 30-minute conversion window and ordered steps.

1. **Homepage to signup:** a funnel over steps 1 to 6.
2. **Clicks by placement:** `signup_cta_click` broken down by `placement`.
3. **Form drop-off:** a funnel over steps 3 to 6, broken down by `src`.
4. **Errors:** `signup_error` broken down by `reason`.
5. **By language:** insight 1 broken down by `locale`, once volume supports it.

Compare `signup_completed` with the distinct `identity.sign_up` audit records for the same days. Expect more audit records than events. Visitors who declined analytics or did not come from a Create account link are missing, and an account whose first session load failed is reported as `signup_error`.

### Roll out

1. Release the web app first. It accepts the new links and ignores visits until it is configured.
2. Release the landing site with the updated consent text and privacy notice.
3. Allow analytics on the homepage, open the form and confirm steps 1 to 4 arrive in the EU project with one visit ID.

To stop, set `VITE_LANDING_POSTHOG_APPROVED=false` and rebuild both clients.

## First-party counters

The browser sends coarse counters to the first-party API. Leave measurement disabled until the release owner has verified the collection purpose, privacy controls, request logging, rate limits and data retention. Existing Office analytics preferences cover a different purpose. This integration does not set cookies, add identifiers, or use those preferences as permission.

The API accepts metrics only when `SIGNUP_METRICS_ENABLED=true`. Each client build also needs `VITE_SIGNUP_METRICS_ENABLED=true` and an approved HTTPS API origin in `VITE_SIGNUP_METRICS_API_URL`. Use localhost only for offline development. The browser omits credentials and referrers, honors Do Not Track and Global Privacy Control, and makes no retries. Disable the API flag to stop ingestion. Disable and rebuild the clients to stop requests.

### What to measure

The API restricts reporting to the landing and app origins. Unknown origins are ignored. It accepts a maximum of 600 validated metrics per instance per minute. High-volume intervals may undercount. Never treat a missing counter as proof of zero visits.

Group the API's `signup_funnel` log records by Berlin calendar day, surface and stage. Use server timestamps. Preserve coverage intervals, deployed revision and the exclusion status of the separate registration report.

| Surface      | Counted event                                                             |
| ------------ | ------------------------------------------------------------------------- |
| Landing      | Page load, Booking preview opened, signup link clicked                    |
| Web          | Signup link clicked from login, signup form view                          |
| Cash         | Signup form view                                                          |
| OpenBuk      | Signup link clicked from login, signup form view                          |
| Signup forms | Invalid attempt, attempted submission, response error, confirmed response |
| Web and Cash | Network interruption classified separately from API response errors       |

These are untrusted event counts. Repeated visits and retries can contribute multiple events. Observations across surfaces cannot be joined to identify individual users. Compare like-for-like coverage. Missing or disabled instrumentation means unknown coverage. A client confirmation may be lost after a successful server commit. Count only distinct qualifying server-side registration events for the signup objective.

## Local checks

Use the signup-flow, signup-analytics and signup-metrics specifications in the web client and the signup-metrics contract specification. They use mocked submissions and transport. Confirm that rejected payloads cannot add fields, unavailable analytics cannot interrupt signup, and the landing CTA still navigates without a successful metrics request.
