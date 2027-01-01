# Coaching Engagements

## Scope

`coaching-engagements` adds a vertical pack for coaching services without breaking module boundaries. The pack owns coaching-specific workflow state and orchestration while reusing:

- `party` for client lookup and coach/client relationships
- `documents` for document storage, linking, and retrieval
- `invoices` plus Stripe billing adapters for invoice issuance and payment capture
- background outbox handlers for retry-safe side effects
- `ai-copilot` tool registration for authorized artifact summarization
- web shared CRUD and i18n packages for list/detail UI and localized user-facing strings

## Persistence

Following the 3-tier persistence strategy, coaching is a mid-sized module and stores its core records in the existing `crm` schema bucket:

- `crm.CoachingOffer`
- `crm.CoachingEngagement`
- `crm.CoachingSession`
- `crm.CoachingEngagementEvent`
- `crm.CoachingArtifactBundle`

Artifacts themselves remain in the shared Documents module and are linked back to coaching via `platform.DocumentLink`.

## Lifecycle

The pack models the booking lifecycle as domain events persisted through the outbox:

- `coaching.booking.requested`
- `coaching.invoice.issued`
- `coaching.payment.captured`
- `coaching.contract.signed`
- `coaching.prep_form.requested`
- `coaching.prep_form.submitted`
- `coaching.meeting_link.issued`
- `coaching.session.completed`
- `coaching.debrief.requested`
- `coaching.debrief.submitted`
- `coaching.export_bundle.requested`

Business gating is enforced in application and domain logic, not only in UI:

- payment-required offers stay blocked until payment is captured
- contract-required offers stay blocked until the contract is signed
- prep-required offers do not issue the meeting link until the prep form is submitted

## Programmes

A paid coaching service can sell a programme of 2–52 sessions, one to four weeks apart. The price covers the whole programme, with one checkout, one invoice and one agreement.

- The client chooses the first session. The session count, interval, time zone and coach are copied to the checkout, so later changes to the service do not affect a sold programme, even when it returns to standard booking.
- After the agreement is signed, a background event books the other sessions at the same local time. The time zone is the booking studio's, or the one in the coach's resource availability when there is no studio. Without either it is UTC, and the time of day then shifts when the clocks change. Each session commits on its own, so a retry continues where the last attempt stopped.
- A session that clashes with another booking or the coach's time off is not booked. It appears under **Sessions to schedule** on the engagement, where the coach picks a time. A cancelled appointment returns to the same list.
- `CoachingSession.bookingHoldId` links a follow-up session to its own Booking hold. It is empty for the first session, which uses the checkout's hold, until the coach picks a new time for it on the engagement.
- Preparation, meeting access, completion and debrief run per session. The engagement completes when every session has taken place and, if the service has a debrief, the debrief of the one held last is submitted. The coach can mark sessions complete in any order.
- A full refund stops further scheduling and preparation emails but does not cancel existing appointments. After a partial refund the programme continues.
- Corely emails the client the schedule once, after signing. When the coach schedules a session later, no email is sent, so the coach agrees the time with the client.

## Client Assistant

A client with a valid document link can ask about their own engagement. It is off by default and is turned on per service. The workspace also needs the `ai-copilot` app.

- The model receives the question, the session dates and the client's own preparation and debrief answers. Coach notes, coach summaries and other engagements are never read.
- An answer must name the records it used. Without a supporting record the client is told that their records do not answer the question. A failed or unreadable reply is reported as unavailable, and only the kind of failure is logged.
- Access and the service setting are checked before the model call and again before the answer is returned.
- Each engagement can ask 20 questions an hour. The audit log records that a question was asked, not its text or the answer.
- Very long histories keep the newest records, shorten the oldest one that is kept, and the client is told that older ones were left out.
- Answers submitted before this feature was released exist only as PDF documents. The assistant does not read them.

## Community Translations

**Coaching > Translations** lists the texts of the coaching screens and client pages with their English source.

- Anyone who can read coaching can suggest a text. `coaching.engagements.manage` is needed to approve, reject or withdraw one and to manage links.
- A coach can create one contribution link per language. It shows interface texts only. Only a hash of its token is stored, and replacing or turning off the link stops the old one.
- Nothing applies before approval. Approved texts apply to that workspace only, and stop applying when the English source changes.
- Placeholders such as `{{name}}` must be kept. At most 300 suggestions from members and 200 from the community can wait per language.
- The texts are stored in extension storage and applied in the browser over the shipped catalog.

## Boundaries

- Controllers call coaching use cases only.
- Only coaching repositories touch coaching Prisma models.
- Cross-module work happens through existing applications and ports:
  - `CustomerQueryPort`
  - `DocumentsApplication`
  - `InvoicesApplication`
  - outbox events consumed by the background runtime
- Coaching never writes invoice or document tables directly.

## Security And Authorization

- All coaching writes require tenant and workspace context.
- Important mutations write audit entries.
- Clients and translation contributors have no account. Asking a question or suggesting a text requires a valid link token and is rate limited. Approved interface texts can be read without a token.
- Public contract/prep/debrief endpoints use hashed access tokens and resolve only the scoped engagement or session.
- AI summaries read only the documents already linked to the engagement and therefore inherit document authorization and provenance.

## UI And Localization

The web pack adds:

- engagement list
- session list
- translations screen and the public contribution page
- engagement detail with programme, workflow, billing, documents, prep/debrief, audit, and AI summary sections

User-facing localization is layered across:

- web UI strings in `packages/web-shared/src/shared/i18n/locales/*`
- localized offer/form labels stored as `LocalizedText`
- worker-generated emails using the engagement locale as the source of presentation text

## Operational Notes

- Worker handlers are written to be retry-safe by checking existing persisted state before sending email, generating meeting links, or creating follow-up records.
- Export bundles are asynchronous and complete through the outbox worker path. Every request builds a new file with the current appointment times.
