# Invoice delivery and receivables

Open an issued invoice in Backoffice or the focused Invoice client to see the
remaining balance, recorded payments, applied credits, and its ten most recent
email attempts. Issuance preserves the invoice document. An email attempt is a
separate record. The delivery history distinguishes a queued attempt, provider
acceptance, delayed delivery, delivery confirmation, bounced mail or spam complaints, and failure.

The existing background runner retries failed sends using one provider request
key per email attempt. If an attempt remains failed or bounces, confirm the
recipient before explicitly choosing **Resend**. On a paid invoice, find
**Resend** in **More actions**. Resend reports delivery after the recipient's
mail server accepts the email. See [Resend delivery events](https://resend.com/docs/webhooks/event-types).

## Record settlement

Use **Record settlement** to record money received or apply a credit approved
outside Corely against the invoice. Enter the amount in the invoice currency.
For a credit, enter the reference from the approved credit document. The
reference can be applied once in the workspace. Corely authorizes the recorder
using the existing payment-recording permission and audits the amount and
reference. The recorder verifies the source approval and its amount in the
system where the credit was approved. A credit approval covering several
invoices needs a distinct allocation reference for each invoice. Use the
authorized settlement screen to apply credit. The Copilot payment tool accepts
cash receipts only.

Each payment or credit applies at most the outstanding invoice balance after
prior settlements. Allocate only the amount due when a customer pays more than
the balance. Track the excess or unapplied receipt in the payment or accounting
workflow. A provider capture, such as a coaching payment, remains recorded in
its source workflow if the invoice allocation needs reconciliation.

Corely shows payments and credits separately. Applying credit leaves the
invoice and its tax snapshot intact and creates an auditable record of its
effect on the outstanding balance. The operation creates no cash entry or
credit document and moves no funds. An invoice with either payment or credit
evidence needs a specialist correction workflow. See [invoice lifecycle](invoice-lifecycle.md).

## Review a reminder

An emailed invoice with a past due date and a positive balance offers **Send
reminder**. Check the recipient, subject, and message in the review dialog.
Corely revalidates the reviewed balance before queuing the message. If the
balance changes while the review is open, Corely loads the new balance and
requires a fresh review. The worker checks the invoice revision just before it
calls the provider and suppresses a reminder when that check detects a change
or settlement. A cancellation or settlement after this check can race with the
provider call. A delivery the provider already accepted cannot be recalled by
editing the invoice.

Review and automatic reminders share one queue slot per invoice per
tenant-local date. By default, users send reminders after review. A workspace
with an explicit positive reminder policy can use the deterministic schedule.
The schedule counts calendar days in the tenant timezone. It applies the
configured grace period from the later of the invoice due date and original
send date, with the existing send-date fallback for invoices without a due
date. The configured weekday and maximum-attempt limits still apply.

## Enable delivery confirmation

Configure the signed Resend callback at `/webhooks/resend` with the existing
`RESEND_API_KEY` and `RESEND_WEBHOOK_SECRET` settings. Subscribe to
`email.delivered`, `email.bounced`, `email.complained`,
`email.delivery_delayed`, and `email.failed`. Use the [Resend verification
guide](https://resend.com/changelog/managing-webhooks-via-api#verify-webhook-requests). A provider
without callbacks can report acceptance; the Invoice client shows confirmed
delivery only when a verified event establishes it.

New Resend attempts carry a tag that identifies the queued delivery. A signed
callback for the tagged recipient receives a retry response while the attempt
is still waiting for its provider ID. Unrelated events and duplicate callbacks
remain safe to acknowledge. Callbacks from earlier, untagged attempts can still
arrive before Corely saves the provider ID. Replay such a callback after the
attempt is visible, or inspect the provider's delivery history.
[Resend webhook event format](https://resend.com/changelog/webhook-event-visibility) ·
[Resend webhook retries and replays](https://resend.com/features/webhooks)

After the provider accepts an email, the worker retries saving its message ID if
the first write fails. A concurrent worker that stops an outdated reminder leaves
the linked delivery and callback history intact. If both writes fail, check
the provider's delivery history before using **Resend**.

## Deploy and roll back

Apply the additive receivables migration first. Pause invoice settlement,
cancellation and reminder submissions and drain or pause invoice email
processing during a rolling deployment. Resume the workflows after every API
instance and outbox worker understands credit-adjusted balances, reviewed
reminder revisions and delivery callback tags. Keep retries for tagged jobs on
compatible workers so they preserve the same provider request.

Retain the migration and audit data during rollback. After credits exist,
serve balances and process applicable invoice writes only with credit-aware
code. If that version cannot be kept online, pause the affected
workspace's invoice balances, settlements, cancellations and reminder
processing until a compatible version is restored. Drain or hold reviewed
reminder jobs and tagged delivery attempts before handing the queue to an
older worker. Reconcile unresolved provider attempts before replaying a send.
