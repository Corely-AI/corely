# CRM segments, email permission and batch email

Issue #781. CRM can now select contacts by tag, custom field value and email permission,
save that selection as a segment, and send one reviewed message to each contact in it.
Opt-outs, hard bounces and complaints are honored on every later CRM send in the
workspace. The same routes serve the Backoffice and the `corely crm` CLI
([CLI guide](./corely-cli.md#crm-contacts-segments-and-batch-email)).

## Ownership

| Concern                                     | Owner                               | Storage                                         |
| ------------------------------------------- | ----------------------------------- | ----------------------------------------------- |
| Contact list filters, tags, search          | Party query (`listSalesIdentities`) | `crm.Party`                                     |
| Custom field value lookup                   | Platform custom attributes          | `ext.ExtEntityAttr` (any field, indexed or not) |
| Email permission basis                      | CRM (`CrmAudienceService`)          | `crm.CrmEmailPermission` (tenant, per contact)  |
| Saved segments                              | CRM                                 | `crm.CrmSegment` (workspace)                    |
| Suppression list                            | CRM                                 | `crm.CrmEmailSuppression` (workspace)           |
| Batches, unsubscribe links, delivery events | CRM mail (`MailBatchService`)       | `crm.CrmMailBatch`, `crm.CrmMailBatchRecipient` |

The migration `20261219120000_crm_segments_permission_batches` adds the five tables in the
existing `crm` schema bucket. Contacts stay tenant-scoped, so the permission basis is too;
segments, suppressions and batches belong to a workspace.

## Contact filters

`GET /crm/identities` accepts, in addition to `kind`, `q`, `cursor` and `pageSize`:

- `tag` (repeat or comma-separate) with `tagMatch=any|all`;
- `field=<key>=<value>` (repeat): exact match on the stored value of the party custom field
  with that key, numbers and booleans coerced by field type, multi-select fields matching
  any selected option. An unknown key is a 400;
- `permission=OPT_IN|EXISTING_CUSTOMER|NONE` (repeat). `NONE` also matches contacts with no
  recorded basis;
- `count=true` adds `total` to the page.

`crmContactFilterToQuery` and `parseCrmContactFilterQuery` in `@corely/contracts` are the
single encoding for web and CLI. A filter, segment or batch resolves to at most 5,000
contacts; larger results ask the user to narrow the filter.

## Email permission

`GET|PUT /crm/identities/:id/email-permission`. The basis is `OPT_IN`, `EXISTING_CUSTOMER`
or `NONE`, with a source, the date permission was given and a required reason. Every change
writes `crm.email_permission.changed` to the audit log with the before and after values.
Writing needs `crm.audience.manage` and `party.customers.read`.

## Segments

`GET /crm/segments` lists segments with a live `count`. `POST /crm/segments` saves a named
filter. `GET /crm/segments/:id` adds the audience summary: total, may be emailed, no email,
no permission basis and suppressed. A contact may be emailed when it has a primary email, a
basis other than `NONE`, and the address is not suppressed.

## Suppression list

One list per workspace with reasons `UNSUBSCRIBED`, `HARD_BOUNCE`, `COMPLAINT` and `MANUAL`,
stored lowercased. `GET|POST /crm/suppressions` lists and adds; `POST
/crm/suppressions/:id/remove` needs a reason and is audited. All three need
`crm.audience.manage`.

Every send from any CRM mailbox in the workspace checks the list: single messages from
`/crm/mailboxes/:id/review|send` are refused with 403 if any recipient is suppressed, and
batch recipients are skipped.

## Batch email

Routes under `/crm/mail-batches` need `crm.mail.batch`, `crm.mail.send`, `crm.deals.read`,
`party.customers.read` and the mailbox's own send policy.

1. `POST /crm/mail-batches` creates a draft: mailbox, segment, subject, text and/or HTML,
   `ratePerMinute` (1-120, default 30). Merge fields are `{{firstName}}`, `{{lastName}}`,
   `{{displayName}}`, `{{email}}`, `{{companyName}}` and `{{unsubscribeUrl}}`, each with an
   optional fallback (`{{firstName|there}}`). Unknown fields are refused. Values are
   HTML-escaped in HTML bodies and kept on one line in subjects.
2. `POST /:id/preview` renders one message (the first contact who may be emailed, or
   `partyId`) and returns the audience summary and an `audienceFingerprint`.
3. `POST /:id/send` requires `approved: true` and the fingerprint from the reviewed preview.
   It returns 409 if any audience member, address, or eligibility changed. On success it fixes
   the recipient list, records skipped contacts with their reason, writes
   `crm.mail.batch.approved` to the audit log and queues the first dispatch.
4. A background outbox step (`crm.mail.batch.dispatch`) claims up to `ratePerMinute`
   recipients and queues its next dispatch in the same transaction. The saved schedule
   prevents an early duplicate dispatch from claiming another slice. Each slice rechecks
   the approver's permissions and mailbox policy. Dispatch checks suppression and
   permission again immediately before each provider send. Each message has one `to`
   address.
5. `GET /:id` reports counts for sent, delivered, failed, bounced, complained, unsubscribed
   and skipped (suppressed, not permitted, no email). There is no open or click tracking.
6. `POST /:id/cancel` stops pending recipients.

Per-recipient idempotency: each recipient is claimed with a lease and sent with the provider
idempotency key `crm-batch/<recipientId>`. After a crash, Resend recipients are retried (up
to three attempts) because Resend deduplicates by that key; Gmail and Microsoft 365
recipients are marked failed instead, because a resend could duplicate the message.

## Unsubscribe and delivery events

- Every batch message gets a footer link (unless the body places `{{unsubscribeUrl}}`) and
  `List-Unsubscribe` plus `List-Unsubscribe-Post: List-Unsubscribe=One-Click` headers
  (RFC 2369, RFC 8058). Single mailbox messages with exactly one recipient get the headers.
  Microsoft Graph only accepts `X-` headers, so Microsoft 365 messages carry the link only.
- Links point at `API_BASE_URL/crm-mail/unsubscribe?token=…`. The token is the tenant,
  workspace, address and optional batch recipient encrypted with AES-256-GCM under
  `CRM_MAIL_UNSUBSCRIBE_SECRET` (64 hex characters), so the address is not in the URL and
  tokens cannot be forged. `GET` shows a confirmation button; `POST` (the button or a mail
  client's one-click request) suppresses the address. Batch creation and approval are
  refused while either setting is missing.
- `POST /crm-mail/webhooks/resend` takes Resend events signed with `RESEND_WEBHOOK_SECRET`.
  `email.delivered`, `email.bounced` and `email.complained` update the batch recipient found
  by provider message ID. Hard bounces and complaints are suppressed. For single messages
  the `crm_tenant`/`crm_workspace` tags identify the workspace, and only messages with one
  recipient are suppressed, because the event does not say which address bounced.
- Gmail and Microsoft 365 do not send delivery webhooks; their bounces arrive as inbound mail
  and are not processed automatically. Corely does not read Gmail accounts connected by signing
  in, so their bounces stay in Gmail.

## Web and CLI

The Backoffice adds a filter bar and total count to the people list (with "Save as
segment"), an email permission card on a person, and pages for segments
(`/crm/segments`), batch email (`/crm/mail-batches`, composer, preview, approve and report)
and the suppression list (`/crm/suppressions`). Approval stays disabled until a preview has
run, and the send carries the reviewed `audienceFingerprint`.

The CLI commands are in the [Corely CLI guide](corely-cli.md#crm-contacts-segments-and-batch-email).
`batches send` requires `--yes` and `--audience-fingerprint` from the reviewed preview.
Web and CLI use the same filter query.

Known limits: CSV export from the people list ignores the new filters, drafts cannot be
edited (cancel and create a new one), and a segment page does not link to a filtered
contact list.

## Audit and outbox facts

`crm.email_permission.changed`, `crm.segment.created`, `crm.suppression.added`,
`crm.suppression.removed`, `crm.mail.batch.created`, `crm.mail.batch.approved`,
`crm.mail.batch.canceled`, `crm.mail.batch.halted` and `crm.mail.batch.completed` are written
to the audit log and the outbox. Facts carry IDs only, not addresses or message content.

## Verification

- `services/api/src/modules/crm-mail/__tests__/mail-batch.int.test.ts` (PostgreSQL) covers
  filter counts, permission audit, segment summary, approval, skipped counts, one recipient
  per message, a simulated hard bounce, the unsubscribe link and audited removal.
- `services/api/src/modules/crm-mail/domain/merge-fields.spec.ts` covers rendering and
  escaping.
