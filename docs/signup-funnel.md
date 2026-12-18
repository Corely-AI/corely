# Signup funnel counters

The browser sends coarse counters to the first-party API. Leave measurement disabled until the release owner has verified the collection purpose, privacy controls, request logging, rate limits and data retention. Existing Office analytics preferences cover a different purpose. This integration does not set cookies, add identifiers, or use those preferences as permission.

The API accepts metrics only when `SIGNUP_METRICS_ENABLED=true`. Each client build also needs `VITE_SIGNUP_METRICS_ENABLED=true` and an approved HTTPS API origin in `VITE_SIGNUP_METRICS_API_URL`. Use localhost only for offline development. The browser omits credentials and referrers, honors Do Not Track and Global Privacy Control, and makes no retries. Disable the API flag to stop ingestion. Disable and rebuild the clients to stop requests.

## What to measure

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

Use the signup-flow and signup-metrics specifications in the web client and the signup-metrics contract specification. They use mocked submissions and transport. Confirm that rejected payloads cannot add fields, unavailable analytics cannot interrupt signup, and the landing CTA still navigates without a successful metrics request.
