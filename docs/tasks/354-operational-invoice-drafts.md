# 354 Appointment invoice drafts

## Tracking and outcome

- [Issue #354](https://github.com/Corely-AI/corely/issues/354) under
  [Invoices #295](https://github.com/Corely-AI/corely/issues/295).
- [Promotion decision](https://github.com/Corely-AI/corely/issues/295#issuecomment-7259165611).
- Branch `354-operational-invoice-drafts` from `development` at `6cc3d2b0a`.
  Reuses the merged lifecycle, operational appointment flow, and authorized assistant
  infrastructure. This slice adds one full service charge per completed or ended,
  reviewer-confirmed OpenBuk appointment. The project-time draft workflow from #578 is retained.

## Reuse and plan

Booking owns the appointment version, eligibility, time and access, while Party resolves the
billing customer. Invoices creates the draft and atomically claims the appointment using extension
storage, with an actor audit and receipt. A separate issuance command revalidates the source
under Booking's existing mutation lock. An issued charge retains the source reservation even
when the invoice is later canceled. Unissued cancellation releases the source for a fresh review.

The optional AI wording suggestion uses the existing prompt registry and model port, with
tenant enablement and a bounded per-user request rate. The model selects from service-derived
wording choices. The caller still reviews the source, manually confirms the agreed charge,
and submits a draft. See [the operator workflow](../backend/appointment-invoice-drafts.md).

## Verification

- The invoice unit suite passed 74 tests.
- The invoice lifecycle suite passed 12 tests against a disposable Docker PostgreSQL database
  after applying the checked-in Prisma migrations. The new cases cover concurrent claims,
  request replay, canceled versus issued reservations, source changes before issuance,
  linked customer enforcement, and bounded AI suggestions.
- Focused Chrome passed both appointment cases. One covers reviewed wording, duplicate source
  indication, and retrying into the saved draft. The other covers access denial with a working
  manual form. The browser uses synthetic session and API responses.
- The API and web builds passed. The web-features typecheck and locale checker report
  existing failures in unrelated areas. All ten locales have the new keys and placeholders.

## UI/UX evidence

Focused Invoice `/invoices/new` in English, using a workspace owner fixture. The source,
recipient, net amount, and confirmation were reviewed on desktop and phone. Keyboard
confirmation reached the existing draft detail page after the in-flight write settled.

- [Desktop at 1280 × 720](../frontend/images/appointment-invoice/appointment-review-desktop.png)
- [Phone at 390 × 844](../frontend/images/appointment-invoice/appointment-review-mobile.png)

## Impact and remaining work

This code uses the existing customer invoice data and extension storage. Deployment does not
require a new migration. Appointments without a Booking receipt, future or canceled appointments,
and free bookings are outside the eligible source selection.

The review follow-up documents the invoice writer pause, rollout verification, and rollback
restrictions for persisted appointment drafts. An older build can edit or issue those drafts
without the source checks. See the [deployment procedure](../backend/appointment-invoice-drafts.md#deploy-and-roll-back).
The follow-up changes documentation only. Checked both Markdown files with Prettier and verified
the local rollout links and diff whitespace.
