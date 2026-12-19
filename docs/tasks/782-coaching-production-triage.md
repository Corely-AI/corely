# 782 Production triage for 1:1 coaching

[Issue #782](https://github.com/Corely-AI/corely/issues/782) tracks production verification of the
coaching walkthrough. The branch `782-coaching-production-triage` targets `development` at
`31732a964`. The follow-ups below track the reported gaps. This record changes no application code.

## Production rerun on 2026-12-19

Vercel showed Backoffice deployment `dpl_7T8tggRACaf7q9eNCrV9FPXFtUV6` for `app.corely.one`.
Cloud Run showed `corely-api-r-b57c57aa` receiving 100% of API traffic. The landing release is
recorded in [#778](https://github.com/Corely-AI/corely/issues/778).

| Check                                | Observed result                                                                                                                                                                                                                                                   |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anonymous entry points               | HTTP 200 on `corely.one/coaching`, `app.corely.one/`, `app.corely.one/openbuk/book`, `app.corely.one/sign/receive`, and `api.corely.one/health`. These requests establish reachability.                                                                           |
| Generated workspace-host control     | A deliberately nonexistent `my.corely.one` subdomain returned HTTP 404 with `DEPLOYMENT_NOT_FOUND`. This matches the error signature from the prior walkthrough. The authenticated **Booking Page** click still needs a rerun in a published synthetic workspace. |
| Production synthetic sign-in         | The saved coaching test account received HTTP 401 `unauthorized` from `POST /auth/login`. This blocked the authenticated steps. The response did not establish the reason for the sign-in failure.                                                                |
| Anonymous appointment picker control | `GET /invoices/appointment-drafts/sources?day=2026-12-19` returned HTTP 401. The picker query with a signed-in invoice manager remains unverified.                                                                                                                |

No business records were created in this attempt. Earlier successes in #782 cover onboarding, a CRM
person and note, a confirmed free appointment, and a standalone intake response. No authenticated
workflow passed end to end on this rerun. Keep the four reported failures and the unverified
delivery, paid checkout, signing, intake linkage and attribution paths out of demonstrations.

## Gap tracking

| Area                        | Follow-up and evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Booking Page                | [#783](https://github.com/Corely-AI/corely/issues/783) tracks the staff link and guest booking against the published studio. The prior successful shared-host OpenBuk path is the comparison. Customer-owned domains are outside scope.                                                                                                                                                                                                                                                              |
| Booking and CRM             | [#699](https://github.com/Corely-AI/corely/issues/699) and [#702](https://github.com/Corely-AI/corely/issues/702) cover verified paid clients and their CRM history. Repeat the free flow in a clean guest session and record any supported staff association. The [invoice selector](../backend/appointment-invoice-drafts.md) supports explicitly selecting a billing customer for a guest booking. That selection supplies the invoice customer and does not establish a CRM link on the booking. |
| Appointment invoice picker  | [#784](https://github.com/Corely-AI/corely/issues/784) tracks the authenticated source query and studio-local date eligibility for elapsed confirmed or completed work. Use a future booking as the exclusion control.                                                                                                                                                                                                                                                                               |
| Invoice seller and delivery | [#785](https://github.com/Corely-AI/corely/issues/785) tracks preview provenance with a blank seller profile and distinct profiles in isolated workspaces. Confirm manual invoice issue and receipt in a controlled inbox during the rerun. [#700](https://github.com/Corely-AI/corely/issues/700) covers invoicing after paid coaching capture.                                                                                                                                                     |
| Assistant                   | [#786](https://github.com/Corely-AI/corely/issues/786) tracks the separate plain-text and synthetic PDF checks, with an actionable error when a reply cannot be generated.                                                                                                                                                                                                                                                                                                                           |
| Paid checkout and signing   | [#698](https://github.com/Corely-AI/corely/issues/698), [#699](https://github.com/Corely-AI/corely/issues/699) and [#700](https://github.com/Corely-AI/corely/issues/700) cover service settings, checkout, invoice and invitation. The [Sign recipient runbook](../devops/corely-sign.md) documents the public signing entry. The 200 response confirms the entry is reachable. Checkout, invitation receipt, consent and staff-side signed status remain unverified.                               |
| Intake                      | The original standalone form submission reached Backoffice. [#703](https://github.com/Corely-AI/corely/issues/703) covers the booking-scoped preparation link, coach visibility and meeting URL for the configured coaching flow. Delivery and the association on the target appointment must still be verified with a controlled inbox.                                                                                                                                                             |
| Signup attribution          | [#787](https://github.com/Corely-AI/corely/issues/787) tracks the product decision and verification via the approved recording path if attribution is required.                                                                                                                                                                                                                                                                                                                                      |

## After the same-version Backoffice redeploy

[Release #789](https://github.com/Corely-AI/corely/issues/789) moved `app.corely.one` to Vercel
deployment `dpl_qA7nkqZbgZEkYPwG5JrehrZMEyTu` from source `55349a661`. The API stayed on
`corely-api-r-b57c57aa`. The browser still had a valid session for the isolated coaching workspace
and rendered its dashboard and invoice list. A fresh sign-in remains unverified.

- **Booking Page.** Opening `/booking/public-page` in the signed-in workspace redirected to its
  generated `my.corely.one` host, which showed Vercel 404 `DEPLOYMENT_NOT_FOUND`. OpenBuk staff
  linked to the shared-host public route. That route rendered the OpenBuk shell and showed a load
  error for this studio. The fixture was left with bookings disabled after the earlier walkthrough.
- **Invoice picker and seller.** On the studio-local date of December 19, **Draft from appointment**
  displayed “Could not load appointments.” The manual form again showed populated seller details.
  Their source is unverified. No invoice was created or issued.
- **Assistant.** A synthetic plain-text prompt left an Assistant entry with no visible reply text
  after the request completed. The PDF path was not repeated.

The renewed session allowed those browser checks. A successful guest booking, appointment
eligibility, seller provenance, PDF response, delivery, checkout, signing and linked intake
remain outside the verified demonstration path.

## Rerun conditions

Use an isolated production workspace and an authenticated test owner. Record the active Backoffice
deployment and API revision, then capture each workflow result with synthetic fixtures. Use a
controlled inbox for invoice, invitation and prep delivery. Verify provider test mode before
starting paid checkout. Record cleanup of any test booking, public intake form or published studio.
The prior synthetic workspace was still pending removal per #782.

UI/UX release evidence is pending for the authenticated walkthrough. The documentation change has
no interface changes.
