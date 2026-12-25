# #867 Homepage-to-signup funnel

[Issue #867](https://github.com/Corely-AI/corely/issues/867). The event contract, configuration, dashboard and rollout are in the [signup funnel guide](../signup-funnel.md).

## Verification

The web app, landing site and API ran in local Docker with a new PostgreSQL database and all migrations applied. Chromium loaded both sites on their production origins through request interception. Signups reached the real local API. PostHog requests were intercepted, so no event reached PostHog.

| Journey                                      | Result                                                                   |
| -------------------------------------------- | ------------------------------------------------------------------------ |
| Analytics allowed, German, 1440 px           | Account created; seven events in order with one visit ID                 |
| Analytics declined, English, 1440 px         | Account created; no PostHog request on either site                       |
| PostHog blocked, English, 390 px             | Account created                                                          |
| Email already registered, Vietnamese, 390 px | `signup_error` with `email_taken`; the form says the email is registered |
| API unreachable, English, 390 px             | `signup_error` with `network`; the form shows the network message        |

Each consented journey also submitted a too-short password first and recorded `validation`. No form values were sent, the signup address was clean and no SDK, flag or replay request was made. The three created accounts matched three `identity.sign_up` audit records and three `confirmed` counters.

`Dockerfile.web` and `Dockerfile.api` on `development` do not produce working images: they omit `patches/`, `assets/` and some workspace packages. The run used temporary copies with those inputs added. The web container ran the Vite development server, as that Dockerfile does.

Not checked: ingestion in the real EU project and Firefox.

## UI/UX evidence

- [Homepage consent, German, 1440 px](./867-assets/homepage-consent-desktop-de.png)
- [Signup opened from Create account, German, 1440 px](./867-assets/signup-desktop-de.png)
- [Homepage, signup and email-taken error in Vietnamese, and lost connection in English, 390 px](./867-assets/journey-phone.png)
- [Privacy notice, Vietnamese, 390 px](./867-assets/privacy-phone-vi.jpg)
- [Analytics preferences in the footer, English, 1440 px](./867-assets/footer-setting-desktop.png)
- [Footer after a choice and reopened on the homepage, then Office, handbook and CRM, 390 px](./867-assets/footer-setting-phone.png)
