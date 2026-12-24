# #867 Homepage-to-signup funnel

[Issue #867](https://github.com/Corely-AI/corely/issues/867). The event contract, configuration, dashboard and rollout are in the [signup funnel guide](../signup-funnel.md).

## Verification

Both production builds ran in Chromium with a synthetic project token. The app build was served on its real origin through request interception, and all PostHog and API requests were mocked. No account was created and no event reached PostHog.

| Journey                                  | Result                                                                                   |
| ---------------------------------------- | ---------------------------------------------------------------------------------------- |
| Consent, German, 1440 px, signup works   | Seven expected events in order with one visit ID                                         |
| Consent, Vietnamese, 390 px, email taken | `signup_error` with `email_taken`; the form shows the API message                        |
| Decline, English, 1440 px                | No PostHog request on either site; signup still works                                    |
| All three                                | Clean signup address, no form values sent, no SDK assets or analytics storage in the app |

Not checked: ingestion in the real EU project, Firefox and the containerised apps.

## UI/UX evidence

- [Homepage consent, German, 1440 px](./867-assets/homepage-consent-desktop-de.png)
- [Signup opened from Create account, German, 1440 px](./867-assets/signup-desktop-de.png)
- [Homepage, signup and email-taken error, Vietnamese, 390 px](./867-assets/journey-phone-vi.png)
- [Privacy notice, Vietnamese, 390 px](./867-assets/privacy-phone-vi.jpg)
