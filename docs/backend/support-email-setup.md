# Customer support email setup

## Reviewer notifications

The Customer Support settings screen lets a workspace administrator select eligible reviewers,
turn on notifications, and set the daily summary's local time and IANA time zone. Reviewers
need both customer support grants. The settings screen flags missing reviewers or selected
reviewers who have lost access. Unassigned conversations remain in the customer queue.

A current reply draft or insufficient-evidence outcome alerts designated reviewers. Urgent and
overdue unanswered conversations surface without waiting for the summary, including manual work
and overdue questions without a proposal. A summary reports new or reopened conversations, ready
drafts, further investigation and overdue responses. Its link opens current counts and grouped
ticket links after checking the reviewer's access. Notification previews contain only generic
labels and counts. Message bodies, contact details, titles and private evidence stay in the ticket.

The existing API outbox schedules the next summary. Replays and overlapping workers share a
workspace schedule and notification keys. A skipped clock hour uses the next valid minute, and
each local date can have one summary. A late summary still allows the next date's summary at its
usual time. When the time zone changes, the last delivery is evaluated in the new zone's calendar.
Saving edits keeps the original proposal notice active. A regenerated proposal has a new notice
and supersedes the older link. Pausing reviewer notifications marks outstanding notices read and
preserves conversations, assignments and response clocks. Resuming notifications or adding a
reviewer checks open, unanswered urgent and overdue conversations through the outbox. The queue
stays usable independently of the notification schedule. Removing a reviewer takes effect on
opening existing notices, even if the person still has ordinary queue access. Re-adding that
reviewer restores their current response alerts without changing other reviewers' read state.

If the daily digest job is terminally `FAILED`, record its event ID and failure code using the
[background recovery procedure](../devops/operational-recovery.md#diagnose-an-interrupted-action).
After fixing the underlying failure, a workspace administrator can turn reviewer notifications off,
save, then turn them on and save again. Verify the replacement digest due at the next configured
time and the response alert reconciliation. The worker ignores any obsolete schedule identity.

## Receiving addresses

In **Settings → Workspace → Email forwarding**, a workspace administrator with Helpdesk enabled
can generate, copy, test, pause and rotate a customer support receiving address. The workspace
keeps its address when paused and resumed. Rotation stops the old address immediately, clears the
status for the previous address and preserves the audit history. Access to the address and its
setup test is restricted to workspace administrators. Share it privately with the mail operator.

The provider setup test confirms the signed callback reached Corely for the current address. A
successful setup test alone does not establish that the normal support address, original sender,
spam copy, ticket intake or Zoho delivery have passed the pilot acceptance checks. Follow
[#996](https://github.com/Corely-AI/corely/issues/996) for those checks and the authorized release.

## Prepare a limited pilot

1. In the private rollout record, confirm the normal pilot recipient and its variants, the pilot
   workspace, the original-sender behavior and the owner of the existing mail path. Record before
   checks for root `corely.one` MX, SPF, DKIM and DMARC, normal Zoho inbound and outbound delivery,
   and the finance intake domains. This setup does not authorize live DNS, mail routing or sends.
2. With the release operator's approval, configure **only `inbound.corely.one`** as a Resend
   receiving domain. Publish only the receiving subdomain record values supplied by the provider.
   Keep root `corely.one` MX, SPF, DKIM and DMARC, all existing Zoho mailbox, alias and routing
   configuration, and the expense and invoice domains unchanged. Set up a dedicated
   `email.received` webhook at `POST /support-email/resend` on the approved API and bind
   `SUPPORT_EMAIL_RESEND_WEBHOOK_SECRET` from its secret store. Keep the provider's raw signature
   headers and body on the request. No sending credentials are needed for address setup.
3. Keep production mail copying off until the ticket intake build and its safety controls are ready.
   In the approved pilot workspace, enable receiving and copy the address. Have the operator of the
   authorized mail path add a copy for **only** the exact pilot recipient. Normal delivery must
   continue independently. Use a copy mechanism that preserves the original sender and routes the
   envelope to the generated address. Confirm the trusted provider event exposes that destination
   to Corely. Never infer it from the subject, From address, customer text or a tenant header.
   If the current mail path cannot provide this scoped copy without changing existing Zoho settings,
   stop and resolve the topology as part of the private rollout. Personal inbox auto-forwarding,
   a personal Gmail read grant, and organization-wide routing or spam bypass are out of scope.
4. Choose **Start setup test** and use the exact test subject in a controlled synthetic message
   through the approved pilot route. Check the original delivery and then **Refresh test result**.
   A signed event for the current receiving address and unexpired subject records the result without
   creating a ticket. Late, replayed and rotated-address probes do not advance the result. If it
   expires, start a new test after checking the mail path and the provider delivery log privately.
5. In the pilot acceptance test, send controlled synthetic clean and spam-classified copies and
   compare both destinations. Verify the original sender survives copying and suspicious mail
   received by Corely remains available in restricted review. Keep spam filtering enabled. Record
   upstream rejects and missing copies as limits or failures. Verify that unrelated recipients and
   the existing finance domains still behave as before.

## Roll back

For replies, first set `SUPPORT_EMAIL_OUTBOUND_ENABLED=false`. The worker leaves undispatched
approvals visible for a configured reviewer to recover after re-enabling. Events for attempts that
already reached the provider can still reconcile.

Pause the pilot workspace address and disable only the newly added pilot copy. Verify the normal
destination still receives controlled mail. Follow the authorized release rollback to turn off the
new webhook and remove only its newly added receiving records if necessary. Leave the root domain,
all existing Zoho settings, the finance intake domains, and stored support data and audit history
in place. Compare before and after results before resuming the pilot.

[Resend inbound setup](https://resend.com/blog/inbound-emails) ·
[Resend webhook setup](https://resend.com/features/webhooks)

## Human-confirmed replies

The customer conversation shows its original verified participant, the approved sender, the subject
and the full plain-text reply. A designated reviewer with the customer support management and review
grants must explicitly confirm. The worker verifies reviewer access and conversation version again
before it claims dispatch. A new customer message can make an earlier confirmation stale.

Workspace administrators can save up to ten default CC addresses in
**Settings → Workspace → Customer support email**. Defaults begin empty. A reviewer
can add, remove or clear copies for the current reply without editing the saved
defaults. The confirmation shows the exact list, and everyone receiving the
reply can see those addresses. The reply retains its original customer as To.
The approved list is recorded with the reply and in its approval audit entry.
Address settings and approved copies are private to the applicable staff views.

For an authorized release only, pin `SUPPORT_EMAIL_OUTBOUND_TENANT_ID` and
`SUPPORT_EMAIL_OUTBOUND_WORKSPACE_ID` to the pilot. Set `SUPPORT_EMAIL_OUTBOUND_FROM` to a sender
already verified with the approved provider, and `SUPPORT_EMAIL_OUTBOUND_REPLY_TO` to the approved
normal support recipient whose scoped copy reaches intake. Bind the dedicated
`SUPPORT_EMAIL_OUTBOUND_RESEND_API_KEY` and `SUPPORT_EMAIL_OUTBOUND_WEBHOOK_SECRET` from secret
management. Subscribe `POST /support-email/resend-delivery` to `email.sent`, `email.delivered`,
`email.delivery_delayed`, `email.failed`, `email.bounced`, `email.complained` and `email.suppressed`.
Only enable dispatch during an authorized rollout. Verify the approved sender and return path under
[#996](https://github.com/Corely-AI/corely/issues/996) while preserving the existing Zoho settings.

Use a sending-only Resend key restricted to the approved sending domain. Signed callbacks work
without an account read key. Automatic status lookup is optional through
`SUPPORT_EMAIL_OUTBOUND_LOOKUP_API_KEY`, and requires separate approval for read access to an
isolated pilot Resend account. Otherwise the approved mail operator reconciles delivery in the
provider dashboard. See [Resend API key permissions](https://resend.com/docs/dashboard/api-keys/permissions).

Provider acceptance leaves a reply awaiting delivery confirmation. Delivery to the receiving mail
server for the original customer stops the response clock at the provider event time. Copy-only
delivery or failure leaves the customer's status and response clock alone.
The customer may still have to open their inbox to read
the message. After delivery, use the ticket status to wait for the customer or resolve the issue.
The outbound Message-ID allows a later customer reply to reach the original conversation.

If the provider acknowledgment is lost, the reviewer can recover the same approved payload with
its original send key for up to 23 hours after the first attempt. If the provider ID is known,
recovery checks its status for single-recipient replies. Resend's lookup reports
an aggregate event, so replies with CC need the signed customer-specific callback.
An approval still waiting to be claimed after 15 minutes can be requeued without
changing the approved content or recipients.

An explicit provider rejection on the first attempt ends that approval as
failed. Correct the reported condition, then review and confirm a fresh reply.
Rejection of a retry leaves any earlier unconfirmed attempt uncertain. If
dispatch was paused before any attempt and the original reviewer loses access,
a current reviewer can confirm a fresh reply after dispatch resumes. That
confirmation retires the earlier unsent approval.
See [Resend API errors](https://resend.com/docs/api-reference/errors) for
provider rejection details.

An unresolved attempt outside the retry window can be marked for manual follow-up.
That action keeps delivery uncertain and preserves the block on additional replies.
The authorized mail operator can replay the signed event after verifying the outcome
in the approved provider account. See [Resend event semantics](https://resend.com/docs/webhooks/event-types)
and [provider idempotency](https://resend.com/docs/dashboard/emails/idempotency-keys).
