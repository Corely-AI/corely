# Invoice delivery and receivables

Open an issued invoice in Backoffice or the focused Invoice client to see the
remaining balance, recorded payments, applied credits, and its ten most recent
email attempts. Issuance preserves the invoice document. An email attempt is a
separate record. The delivery history distinguishes a queued attempt, provider
acceptance, delayed delivery, delivery confirmation, bounced mail or spam complaints, and failure.

The existing background runner retries failed sends using one provider request
key per email attempt. If an attempt remains failed or bounces, confirm the
recipient before explicitly choosing **Resend**. Resend reports delivery after the
recipient's mail server accepts the email. See [Resend delivery events](https://resend.com/docs/webhooks/event-types).

## Record settlement

Use **Record settlement** to record money received or apply a credit approved
outside Corely against the invoice. Enter the amount in the invoice currency.
For a credit, enter the reference from the approved credit document. The
reference can be applied once in the workspace. Credit amounts cannot exceed
the invoice's outstanding balance. A credit approval covering several invoices
needs a distinct allocation reference for each invoice.

Corely shows payments and credits separately. Applying credit leaves the
invoice and its tax snapshot intact and creates an auditable record of its
effect on the outstanding balance. The operation creates no cash entry or
credit document and moves no funds. An invoice with either payment or credit
evidence needs a specialist correction workflow. See [invoice lifecycle](invoice-lifecycle.md).

## Review a reminder

An emailed invoice with a past due date and a positive balance offers **Send
reminder**. Check the recipient, subject, and message in the review dialog.
Corely revalidates the reviewed balance before queuing the message and checks
the invoice revision again before handing it to the provider. A cancellation
or settlement before that handoff suppresses the queued reminder.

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
