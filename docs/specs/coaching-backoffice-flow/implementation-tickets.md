# Paid 1:1 coaching implementation tickets

These tickets cover the [illustrated coach and client flow](./README.md) inside one Backoffice workspace. Coaches use **All apps → Booking**, **Corely Sign**, and **CRM** to reach existing features. The client uses public links on the Backoffice host and the existing Stripe checkout adapter. The slice covers one fixed-price, 1:1 service per configured offer, one assigned coach, and repeat visits by the same client.

All eight issues are in the [Corely Project #1 Backlog](https://github.com/orgs/Corely-AI/projects/1/views/1). GitHub’s native **Blocked by** links follow the delivery order below.

## Existing work to reuse

| Owner                        | Existing behavior and remaining work                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Booking                      | The [hold use case](../../../services/api/src/modules/booking/application/use-cases/create-hold.usecase.ts), [booking command](../../../services/api/src/modules/booking/application/use-cases/create-booking.usecase.ts), and [hold expiry adapter](../../../services/api/src/modules/booking/infrastructure/prisma-booking-hold-expiry.store.ts) supply the slot lifecycle. Give the paid coaching path distinct checkout and signature deadlines. The [Backoffice Booking launch](../../tasks/609-openbuk-corely-booking.md) and [appointment lifecycle](../../tasks/318-reviewed-appointment-lifecycle.md) supply existing entry points. |
| Corely Sign                  | [Backoffice public signing](../../tasks/525-public-signing-on-backoffice.md) already supports template publication, invitations, public signing, and sealed PDFs. The [coaching agreement adapter](../../../services/api/src/modules/coaching-engagements/application/native-agreements.ts) supports staff-created linked requests. The [completion handler](../../../services/api/src/modules/background/runtime/modules/sign/sign-invitation.handler.ts) presently records verification in Coaching. The drafts add payment-triggered sending and Booking confirmation.                                                                    |
| Coaching, Invoices and Forms | [The existing coaching module](../../features/coaching-engagements.md) and [merged coaching pack](https://github.com/Corely-AI/corely/pull/259) supply lifecycle, payment, invoice, prep, and debrief code. Its public booking creates a customer per booking, it uses its own slot path, and the staff export produces a summary. Reuse the useful application behavior around canonical Booking, Party, Sign, and Documents records. Existing [appointment invoice drafts](../../backend/appointment-invoice-drafts.md) supply source-linking and billing safeguards.                                                                      |
| CRM and Party                | The [CRM contact detail](../../../packages/web-features/src/modules/crm/components/crm-identity-detail.tsx) already exposes a Party identity and timeline. Add a coaching section that reads the authoritative records by authorized client and coach. Preserve the existing identity and record permissions described in [Customers and CRM](../../backend/customers-and-crm.md).                                                                                                                                                                                                                                                           |

The draft split is based on checkout **8eec665e5**, the illustrated flow, and a targeted GitHub search for coaching and paid-booking work. The keys below are local references. The example uses a full refund for an unsigned paid slot, a 24-hour prep reminder, and a 20-minute debrief delay. Keep the example values configurable where the workflow calls for it. Recurring programs, progress dashboards, agency accounts, AI history search, and a general workflow designer are follow-on scope.

## Delivery order

| Specification                                                                   | GitHub issue                                           | Outcome                                                                  | Depends on                                                                                                        |
| ------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| [COACH-01](#coach-01-configure-a-paid-coaching-service-in-booking)              | [#698](https://github.com/Corely-AI/corely/issues/698) | Configure a paid coaching service and select its published Sign template | Existing Booking and Sign                                                                                         |
| [COACH-02](#coach-02-book-and-pay-on-the-backoffice-host)                       | [#699](https://github.com/Corely-AI/corely/issues/699) | Book and pay against a Booking hold tied to a verified client            | [#698](https://github.com/Corely-AI/corely/issues/698)                                                            |
| [COACH-03](#coach-03-issue-the-invoice-and-send-the-sign-request-after-payment) | [#700](https://github.com/Corely-AI/corely/issues/700) | Issue the invoice and send one Corely Sign request after capture         | [#699](https://github.com/Corely-AI/corely/issues/699)                                                            |
| [COACH-04](#coach-04-confirm-the-paid-booking-or-release-and-refund-the-hold)   | [#701](https://github.com/Corely-AI/corely/issues/701) | Confirm on verified signature, or release and refund an unsigned hold    | [#700](https://github.com/Corely-AI/corely/issues/700)                                                            |
| [COACH-05](#coach-05-show-one-coaching-record-per-client-in-crm)                | [#702](https://github.com/Corely-AI/corely/issues/702) | Show next action and history on the existing CRM contact                 | [#701](https://github.com/Corely-AI/corely/issues/701)                                                            |
| [COACH-06](#coach-06-send-preparation-and-unlock-meeting-access)                | [#703](https://github.com/Corely-AI/corely/issues/703) | Send prep and provide meeting access after submission                    | [#702](https://github.com/Corely-AI/corely/issues/702)                                                            |
| [COACH-07](#coach-07-complete-the-session-and-send-the-debrief)                 | [#704](https://github.com/Corely-AI/corely/issues/704) | Complete the session, save a private note, and send the debrief          | [#702](https://github.com/Corely-AI/corely/issues/702)                                                            |
| [COACH-08](#coach-08-let-clients-download-a-pdf-of-their-session-documents)     | [#705](https://github.com/Corely-AI/corely/issues/705) | Give verified clients the actual session PDFs through a secure link      | [#703](https://github.com/Corely-AI/corely/issues/703) and [#704](https://github.com/Corely-AI/corely/issues/704) |

COACH-06 and COACH-07 can be developed in parallel once the CRM entry point has landed. Keep intermediate paid flows behind existing workspace and service publication controls. A workspace can use the illustrated flow when its Booking, Corely Sign, CRM, Forms, and payment capabilities are available.

## COACH-01 Configure a paid coaching service in Booking

**Outcome.** An authorized coach configures and previews a 1:1 paid service under **Backoffice → All apps → Booking → Services**.

**Scope and owner.** Extend the [Booking service editor](../../../apps/web/src/modules/booking/screens/ServiceEditorPage.tsx) and Booking's service configuration with one eligible coach/resource, duration, price and currency, an approved signature deadline and refund policy, and a published single-client Corely Sign template revision. Expose automatic invitation after verified payment as an explicit service setting. Resolve templates through Sign and keep lightweight settings in existing service configuration or extension storage. Snapshot the terms used for each booking so edits apply to later bookings. COACH-06 and COACH-07 add the prep and debrief settings shown in the [service mockup](./assets/design-forms-and-emails.png).

**Acceptance checks**

- From the existing catalog, an authorized coach opens **Booking → Services**, saves the settings, and sees them when reopening the editor.
- A draft or out-of-workspace template, ineligible resource, invalid price, or deadline at or after session start is rejected server-side. An offer with incomplete payment or Sign setup remains private.
- A change to price or published template revision leaves an existing booking's terms intact. Standard Booking services and their public journeys pass regression checks.

**Evidence.** Capture service setup and validation in Backoffice. Cover authorization and existing service compatibility in focused tests.

## COACH-02 Book and pay on the Backoffice host

**Outcome.** A verified client selects one available slot and pays against a Booking-owned hold. The return page reflects the payment state.

**Scope and owner.** Booking owns availability, resource conflicts, and provisional occupancy. Reuse its hold and public workspace checks and the [coaching Stripe adapter](../../../services/api/src/modules/coaching-engagements/infrastructure/payments/stripe-coaching-payment-provider.adapter.ts) behind the existing checkout integration. Use the canonical Party ID after client verification and workspace authorization. For a first visit, create or link one verified Party through its public API. If matching is ambiguous, keep the claim unresolved for explicit resolution. Booking's guest snapshot can supply contact details, and the verified link supplies Party authority. Keep the checkout hold and post-capture signature deadline distinct once verified payment reserves the slot.

**Acceptance checks**

- On the Backoffice public link, the client sees the timezone, full price, signature deadline and refund terms before paying. Two concurrent selections of the same slot cannot both obtain a payable hold.
- An authenticated provider event with matching booking, merchant, amount and currency records payment once. Checkout return alone displays processing or the stored result. Failed or abandoned checkout releases the preliminary hold.
- A verified repeat client maps to the same Party within the authorized workspace. An unverified email match or a Party from another workspace cannot expose or reassign a client's history.
- Capture arriving after checkout expiry is reconciled through the payment path in COACH-04. The late payment cannot occupy a slot allocated to someone else.

**Evidence.** Capture public slot selection and payment return at phone and desktop sizes. Test real Booking contention and a fake Stripe provider in isolation.

## COACH-03 Issue the invoice and send the Sign request after payment

**Outcome.** A valid Stripe capture results in one invoice, one linked Corely Sign invitation, and an **Awaiting signature** booking.

**Scope and owner.** Reuse the [coaching capture handler](../../../services/api/src/modules/background/runtime/modules/coaching/handlers/coaching-payment-captured.handler.ts), Invoices application, and Sign's existing request, send and invitation operations. The event-driven coaching workflow binds the existing Booking hold, verified client, and snapshotted published template revision. Service configuration authorizes the deterministic send. Sign owns recipient access, expiry, consent, delivery, and verification.

**Acceptance checks**

- Verified payment produces one issued invoice through the configured workspace billing context and one request for the correct client, pinned to the original template revision. The invitation opens the existing Backoffice signing page and expires at the agreed deadline.
- Replayed captures and partial retries reuse the existing invoice and Sign request. An invoicing or delivery failure has a visible retry state, and a retry sends only the outstanding artifact or message.
- The client can see the invoice and invitation status on the pending booking receipt. Sign and Backoffice identify the linked request. Existing manual Sign requests retain their normal send controls.

**Evidence.** Capture **Awaiting signature** and the linked Sign request. Integration tests inject retries between invoice issue, request creation, and sending. Existing Sign browser tests cover recipient consent.

## COACH-04 Confirm the paid booking or release and refund the hold

**Outcome.** A verified signed agreement confirms the correct paid slot. A missed deadline releases the slot and shows the agreed payment outcome.

**Scope and owner.** Corely Sign emits verified completion once the sealed PDF is available. Booking applies the confirm or release decision against the active paid hold under its normal resource checks. The workflow links the original sealed PDF through Documents and uses the existing payment refund and Invoices correction operations. Use a single retry-safe decision for signature acceptance versus expiry and retain audit and refund reconciliation. Read the trusted Sign acceptance timestamp so a signature submitted on time retains the slot while PDF verification completes.

**Acceptance checks**

- A matching completed Sign request with an on-time acceptance confirms the still-held paid slot once, links its sealed PDF, and sends one confirmation. Submitting a signature shows receipt while verification is pending.
- At an unsigned deadline, Booking releases the slot, closes the pending Sign request, and requests one full refund under the offer policy. The client sees refund requested, completed, or needs attention according to the provider result. The linked invoice follows the normal correction process.
- Expiry racing with on-time acceptance, repeated completion, cross-workspace requests, and late capture or signature all resolve without two occupants or duplicate refunds. Once a slot is released, late signing cannot confirm it. Verification failure or an unresolved refund remains visible for authorized operator recovery.

**Evidence.** Capture confirmed and expired/refund states. Integration tests control time and exercise provider and Sign event ordering, retry, and conflict. Verify the policy for how long a failed finalization can keep the slot before opening the service to real payments.

## COACH-05 Show one coaching record per client in CRM

**Outcome.** The assigned coach opens **Backoffice → CRM → People → client → Coaching** and sees the next session and previous sessions together.

**Scope and owner.** CRM composes a read view from the canonical Party and the Booking, Invoices, Sign, and coaching public interfaces. Use the [CRM contact detail](../../../packages/web-features/src/modules/crm/components/crm-identity-detail.tsx) and the [client record mockup](./assets/design-crm-client-record.png). Return the next action with its date or deadline, chronological history, and links to source records. COACH-06 and COACH-07 add **Preparation due**, **Ready for session**, and **Debrief pending**.

**Acceptance checks**

- A returning client from COACH-02 shows two sessions on one contact. The coach can open the upcoming booking, payment, invoice, and Sign agreement from the record.
- **Awaiting signature**, **Confirmed**, and **Released** reflect the source state. The view handles a missing artifact, pending delivery, and a client with no sessions.
- Tenant, workspace, and coach assignment are enforced on the API. General CRM contact access alone cannot reveal questionnaires, private notes, document links, or coaching history belonging to another coach.

**Evidence.** Capture the CRM entry point, two-session history, and empty or restricted states at appropriate viewports. Test assigned and unassigned coach reads, workspace scope, and older linked records.

## COACH-06 Send preparation and unlock meeting access

**Outcome.** The client completes a preparation questionnaire after confirmation. The assigned coach sees it, and the client receives the meeting URL.

**Scope and owner.** Add the prep questionnaire, reminder timing, and editable email to the existing service settings. Reuse [coaching prep dispatch](../../../services/api/src/modules/background/runtime/modules/coaching/services/prep-form-dispatch.service.ts), Forms validation or the existing coaching questionnaire contracts, and the API background runtime. Use a Backoffice public form with booking-scoped access. Replace the placeholder join path with a coach-configured meeting URL validated by the workflow.

**Acceptance checks**

- Confirmed bookings receive the reminder at the configured lead time. If confirmation falls inside the reminder window, the upcoming confirmed appointment is eligible immediately. A canceled or unsigned booking does not receive a reminder.
- One submission saves the answers, notifies the assigned coach once, and delivers a working meeting URL to the client once. Retrying preserves the same answer and delivery records. Before required prep is complete, the meeting URL remains gated.
- The CRM record shows **Preparation due**, then **Ready for session**, and links the submitted answers for the assigned coach.

**Evidence.** Capture the service prep settings, client form on a phone, and the coach's before/after states. Verify time-window behavior, retries, and access with a fixed clock and captured test email.

## COACH-07 Complete the session and send the debrief

**Outcome.** The coach records a private session note from the CRM contact and the client receives a debrief after the configured delay.

**Scope and owner.** Add the private note and completion action to the coaching section in CRM. Reuse [coaching session completion](../../../services/api/src/modules/coaching-engagements/application/use-cases/complete-coaching-session.usecase.ts) and the [debrief worker](../../../services/api/src/modules/background/runtime/modules/coaching/handlers/coaching-session-completed.handler.ts). Extend the existing service settings with the questionnaire, editable email, and delay. Schedule from actual completion through the API background runtime. Store the note with the session's coaching access rules.

**Acceptance checks**

- The assigned coach completes the session once and saves a private note. Completion records the actual time and schedules one deadline per session, such as 20 minutes later. Retried completion does not duplicate the note or email.
- The link opens that client's debrief in Backoffice and accepts one validated submission for the correct session. The CRM section shows **Debrief pending** and then **Submitted**. The private note is available in authorized session history and absent from the client response.
- A different coach and another workspace cannot complete the session or retrieve its note. A canceled session does not emit a debrief invitation.

**Evidence.** Capture the completion dialog, scheduled debrief, and mobile client form. Test elapsed-time scheduling and duplicate completion and submission.

## COACH-08 Let clients download a PDF of their session documents

**Outcome.** A verified client downloads one PDF bundle with their invoice, signed agreement, and submitted prep and debrief forms.

**Scope and owner.** Reuse existing Documents links and the asynchronous [coaching export worker](../../../services/api/src/modules/background/runtime/modules/coaching/handlers/coaching-export-bundle-requested.handler.ts). Replace the staff summary output for this client use case with the actual client-visible records. Generate from an explicit allowlist at download time or from a versioned snapshot with a short-lived access grant. Where the sealed agreement is packaged in a combined PDF, include the original sealed bytes as an attachment and keep the original available for direct download.

**Acceptance checks**

- The client's secure Backoffice link displays the available documents for the selected booking. The bundle contains readable invoice, agreement, prep, and debrief content when all four exist.
- The PDF bundle and access grant are scoped to that client, booking, and workspace. Private coach notes, other clients' documents, and Sign evidence restricted to staff are excluded. Test these cases against the produced file as well as the UI.
- The sealed agreement recovered from the bundle matches the Corely Sign original. An updated submission refreshes the eligible bundle, and expired, revoked, or unavailable links show a recoverable state.

**Evidence.** Capture the client document page and inspect a generated PDF from a synthetic completed session. Exercise authorization, document freshness, and an original-artifact integrity check.

## Flow coverage and rollout

| Walkthrough step                                | Ticket or reuse                                                                                                                                     |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open connected tools                            | Existing All apps catalog and workspace navigation, verified from the illustrated flow. COACH-01 and COACH-05 exercise their existing entry points. |
| Set up the service and agreement                | COACH-01, existing Sign template publication, plus settings added by COACH-06 and COACH-07.                                                         |
| Pay and send the Sign request                   | COACH-02 and COACH-03.                                                                                                                              |
| Verify signature, confirm, or expire and refund | COACH-04.                                                                                                                                           |
| Prepare and meet                                | COACH-05 and COACH-06.                                                                                                                              |
| Finish, debrief, and download documents         | COACH-07 and COACH-08.                                                                                                                              |
| Return for a second session                     | COACH-02 and COACH-05.                                                                                                                              |

Use the [connected-app ownership rules](../../architecture/connected-apps.md) and [persistence strategy](../../architecture/DATABASE_PERSISTENCE_STRATEGY.md). Booking stays authoritative for occupancy, Sign for signature and sealed artifact, Party for client identity, and Invoices for invoicing. Coaching owns its workflow and private notes. Cross-module reads and commands use public interfaces and shared contracts. Persist transitions with their outbox events and keep provider effects safe to retry. Document any necessary additive data change and how older bookings and events continue to work.

Before enabling a paid offer, verify the workspace's merchant and billing context, published template and signing delivery, signature cutoff and finalization recovery, and refund policy. Use a disposable workspace and test payment provider for an end-to-end pass that includes a returning client, an unsigned expiry, and a denied private-record read. Test the ordinary Booking and Sign journeys too. To stop the pilot, close new bookings first, then let outstanding signing, confirmation, and refund work resolve while retaining access to historical records. These are implementation acceptance checks for the drafts.
