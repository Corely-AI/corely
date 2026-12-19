# CRM communications and calendar privacy

Current implementation for #626; this is not evidence of live provider delivery.

## Ownership and access

CRM Mail owns mailbox messages/checkpoints and private access policies. Integrations owns
encrypted credentials and provider clients. CRM owns record links, shared communication
activities and MEETING activities. Small policy, receipt and private-calendar records use
existing extension storage; no new schema or tables are required. Booking remains authoritative
for reservations and resources.

Every mailbox command requires authenticated current account, membership, workspace, CRM
enablement and the relevant permissions. Mailbox creation/configuration requires
`crm.mailboxes.manage`; credential configuration separately requires
`settings.integrations.manage` (listing permits read or manage). Submitted workspace selectors
must match trusted context. Read/send grants are explicit active workspace members, in addition
to `crm.mail.read` / `crm.mail.send`; sending/sharing also requires activity management.
Changing credential/configuration/status invalidates mailbox approval through a fingerprint.
The fingerprint is opaque and contains no secret. Configuration checking is local validation,
not a provider authentication or sender-ownership check.

Each tenant sends with its own mail connections. The one exception is the Corely operator
tenant, named by `CORELY_TENANT_ID`: its Resend connection may set
`config.credentials = "corely_platform"` to send with the API's own `RESEND_API_KEY` (sender
defaults to `RESEND_FROM`, reply-to to `RESEND_REPLY_TO`) instead of a stored key. Integrations
rejects that setting for any other tenant when a connection is created or updated, and again on
every send and connection check, so a connection left behind after `CORELY_TENANT_ID` changes
cannot reach Corely's key. Such connections store no secret. Inbound reply routing
(`findResendRecipientTenants`) still considers only connections with a stored key.

Missing approval and paused/revoked access deny provider paths. Blocked recipients apply to
To/Cc/Bcc. The stored date threshold filters retrieved messages before persistence; it does not
delete historical stored messages or claim to prevent upstream retrieval outside that period.

## Review and durable send

`POST /crm/mailboxes/:id/review` creates a status-only receipt, scoped to tenant/workspace/
mailbox/current sender. `POST :id/send` requires explicit approval and an idempotency key.
The receipt stores a payload fingerprint and attempt/acknowledgement state, without email body,
subject or recipient list. The client must retain its identical draft and nonce for recovery.
Drafts are deliberately not persisted in browser storage.

A transaction commits intent before a provider call. A mailbox-specific advisory lock, receipt
version and lease reject concurrent attempts. Provider acknowledgement is committed before the
mailbox message is recorded. If message recording fails, the same request can finish it without
another provider call. Bcc and private provider checkpoints are removed from response projections.
Acknowledgement is not final delivery; outgoing records do not fabricate a delivery timestamp.

Resend receives a stable `Idempotency-Key`. A receipt permits at most three attempts and expires
23 hours after review, within the provider's documented 24-hour key lifetime. The payload and
approved connection must remain unchanged. Gmail and Graph do not automatically resend an
uncertain attempt. A stale sending lease is displayed as uncertain; users must reconcile the
provider mailbox before explicitly starting another message. No background fact handler sends
mail. Receipt status is available through `POST :id/delivery-status` with the original nonce.

Provider references: [Resend idempotency keys](https://resend.com/changelog/idempotency-keys)
and [Graph sendMail](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0).
The Graph adapter accepts its empty 202 response without trying to parse JSON.
Tests use fake ports/fetch responses and synthetic credentials only.

## Synchronization and sharing

Thread/message upserts, opaque cursor and monotonically increasing sync revision commit in one
transaction under a mailbox advisory lock. Both prior cursor and revision must match. This covers
terminal null-to-null checkpoints as well as duplicate provider messages. Failed persistence
rolls back the entire checkpoint. Grants and credential identity are checked before/after
retrieval; provider adapters compare the expected fingerprint against the resolved credentials.

Mailbox retrieval does not automatically project inbox contents into CRM records or AI context.
Sharing requires mailbox sharing permission, current reader/activity rights, an explicit user
confirmation and current target record access. Only the displayed subject/preview is copied into
an existing CRM communication activity, through the owning module's public service. Bcc, raw
provider payloads and private message identifiers do not become audit/outbox payloads. Sharing
the same message with the same target reuses its command result; current rights are rechecked
before returning a cached result.

Mailbox setup/list queries are bounded to 100 candidates per workspace; accessible lists only
return approved current-user entries. Stored-message lists show the latest 50 rows. These screens
are not a complete historical mail client.

## Private manual calendar

`/crm/calendar` provides day/week/month range selection and an agenda with the shared date picker.
Meetings require a valid existing Party, Lead or Deal. Creation, editing and complete/cancel
transitions have version checks, idempotency, audit and transactional facts. Only the current
owner in the current workspace can retrieve private sidecars. Linked record rights are checked
again for reads and command replays.

Private title/body/location/attendee emails live in the owner-scoped extension sidecar.
The associated MEETING activity contains neutral `Busy` text and time bounds. Generic activity
creation cannot forge reserved calendar metadata; generic update/complete commands reject
calendar-managed entries. Timelines/search/AI receive no private sidecar retrieval path.
The sidecar and activity change together or roll back together. No invitations are sent.

Instants are normalized to UTC, with an IANA time zone retained on the meeting. The editor and
agenda explicitly identify the browser display time zone. Native local date/time editing converts
to instants; this does not implement a general recurrence or DST ambiguity editor. Ranges are
limited to 93 days / 200 returned meetings and individual duration to seven days. The calendar
uses private extension JSON filters; large-scale calendar indexing is not claimed.

## Existing paths and limits

Existing communication `send` commands only record a queued status and do not deliver through
a provider. Sequence `EMAIL_AUTO` steps previously fabricated SENT; they now prepare a DRAFT
with approval metadata, keeping the wire step type compatible. Manual sequence tasks remain.
Provider-backed sequence expansion is deferred until its deterministic consent policy and
delivery integration are reviewed.

The separately configured, signed legacy Resend inbound webhook remains an explicitly configured
server integration that can associate incoming messages with records. It rejects missing secrets,
requires a verified original raw body, and derives tenant authority from one active recipient
configuration through Integrations. Generic communication callbacks require the configured service
token and consistent tenant context. See [access verification](./crm-access-verification.md). It is not the private
mailbox sync path and has not been migrated into mailbox policies. The generic OAuth callback
is a placeholder, not a completed mailbox or calendar onboarding flow. No additional provider,
live-authentication, recurrence, invitation delivery or external calendar synchronization is
claimed here. Notifications keeps its existing ownership; status facts do not duplicate its
delivery engine.
