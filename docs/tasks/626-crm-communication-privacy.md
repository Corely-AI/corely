# 626 — CRM communications and calendar privacy

Issue #626, parent #611, prerequisite #620. Branch `626-crm-communication-privacy`;
temporary base `625-crm-typed-fields` at 4a784430 (#650). The prerequisite tree is clean.

## Existing owners and observed gaps

CRM Mail already owns mailbox/thread/message persistence, send and synchronization ports.
Integrations owns encrypted connection credentials and provider clients. CRM Activities already
owns MEETING/TASK/COMMUNICATION records and record links. Notifications and the API-hosted
outbox remain the existing delivery/status infrastructure. No new service, schema or duplicate
booking/appointment record is justified.

Observed: mailbox creation accepts its submitted workspace, send has no explicit per-message
approval or retry key, and sync upserts threads/messages before updating its cursor outside a
transaction. Connection resolution by ID does not itself enforce active status/workspace.
These are implementation gaps, not claims about provider behavior.

## Plan

1. Add trusted current actor/workspace/connection checks and explicit mailbox permission/consent
   through existing extension storage. Deny missing/revoked policies; keep provider paths bounded.
2. Add approved, idempotent outgoing commands with durable state and stable provider retry keys.
   Treat ambiguous delivery as requiring reconciliation when a transport cannot deduplicate.
   Keep private bodies out of audit/outbox facts and require explicit record sharing.
3. Make message/checkpoint writes atomic and reject stale concurrent sync cursors. Verify replay,
   partial failure, revoked connections and record associations with fake adapters and PostgreSQL.
4. Reuse CRM MEETING Activities for a manual calendar and lifecycle. Keep private meeting content
   in an owner-protected extension sidecar so generic timeline/AI consumers see neutral busy data.
   Preserve authoritative Booking ownership and use existing task/note commands for follow-up.
5. The supplied calendar requirement explicitly permits Google/Outlook as later adapters.
   Record their consent/scope, occurrence-ID, privacy and checkpoint contracts before adding
   provider paths. Do not silently reuse a Gmail connection as calendar permission.
6. Render affected manual/settings/calendar flows with shared brand controls, supported locales,
   phone/desktop/theme/loading/error/keyboard evidence. No live send or provider-credential test.

## Implemented behavior

Mailbox approval is scoped to the current workspace and explicit active members, with separate
credential/read/send permissions, recipient blocks, pause and credential-change reapproval.
Durable reviewed send receipts preserve intent and provider acknowledgement across storage
failures. Resend retries reuse a provider key within a bounded window; Gmail/Graph uncertain
outcomes require reconciliation. No body/subject/recipient list enters receipt facts.

Synchronization now commits messages, threads, cursor and revision atomically with CAS, including
terminal null cursors. Private mail is shared only after explicit confirmation and current record
access, through CRM's public owner service. Repeated same-message/target sharing is deduplicated.

The manual calendar reuses MEETING activities with neutral Busy text and owner/workspace private
sidecars. Versioned edit, complete/cancel and replay checks preserve privacy and atomicity.
Generic activity mutations cannot bypass those commands. Calendar provider/occurrence contracts
are [proposed separately for review](../architecture/crm-calendar-adapters.md); no external
calendar consent, invitations, recurrence or synchronization is claimed.

The existing automatic sequence step falsely marked mail SENT without provider delivery; it now
creates an open review draft. Existing queued communication records and the separately configured
signed legacy inbound webhook are documented limits, rather than private mailbox delivery claims.

## Actual verification

- PostgreSQL/fake-transport suite: **21 passed** across six files in 159.46 seconds.
  Covers consent/replay/rotation/workspace/role denial, recipient blocks, audit rollback,
  receipt concurrency, unknown outcomes, lost acknowledgement persistence, safe mailbox-record
  recovery, Resend key reuse, expiry, atomic terminal checkpoints, private sharing and calendar
  lifecycle/privacy/revoked-record replays. No provider was called.
- Provider/sequence units: **9 passed** in 3.33 seconds. Includes stable Resend header, empty
  Graph 202, configured-origin guard, credential fingerprint/status pinning and truthful drafts.
- Chromium journey: **1 passed**, final complete matrix 45.3 seconds.
  API-backed setup, current mailbox approval and meeting create/edit/cancel are real local flows.
  Send uncertainty/status, populated mail/share presentation and denied UI use explicit browser
  route mocks; PostgreSQL cases separately prove their backend behavior.
- Captured **47 screenshots**: 36 combinations of three pages × EN/DE/VI × light/dark ×
  390×844 / 1440×900, plus loading, empty, consent, review, uncertainty, sharing, denial and
  meeting lifecycle/detail states. Sixteen selected, sanitized synthetic-data images are linked below.
- Contracts, API and production Backoffice builds pass. API and Web Shared typechecks pass.
  Web Features still reports the five previously recorded Cash/People test errors; no CRM
  diagnostic remains. A final PostgreSQL regression also confirms that Resend provider identity survives DTO projection (one passed, 54.79 seconds). Architecture reports the same **53** pre-existing findings. The new
  checkpoint integration test lives in the test directory, so it adds no architectural finding.
- Used owned Docker API/database/storage and production Backoffice preview on 3618/5617/4620/8618.
  The checked-in 13-migration schema is unchanged. No remote migration, release, real message,
  provider authentication check or live calendar action was performed.

Reproduce integration checks with root Vitest's `vitest.workspace.int.ts`, the CRM Mail
`__tests__` directory, `calendar-privacy.int.test.ts` and the existing sync transport test,
using `--maxWorkers 1 --minWorkers 1`. Unit tests use `vitest.workspace.ts`.
Browser coverage is `apps/e2e/tests/crm-communication-privacy.spec.ts`, Chromium/one worker,
against the isolated Docker URLs and harness secret; synthetic credential setup never authorizes
a live send test.

## UI/UX and brand review

Reuse shared page layout, theme tokens, typography, Card, Select, Calendar, Table, Input, Checkbox,
Button and Dialog. Added content padding, correct sender/configuration copy, localized close
labels, date/time color schemes, resolved record labels and the missing Mail icon registry entry.
Corrected a pre-existing DTO mapper that incorrectly reported Resend mailboxes as Gmail; the
Resend screen now omits unsupported inbox sync. Shared dialogs now
honor reduced motion; the browser checks the computed animation. Drafts remain available through
errors, repeated sends retain the same nonce, and unknown outcomes have an explicit reconciliation
explanation. Escape dismissal, confirmation gating, associated labels, wrapping, keyboard focus,
phone/desktop overflow and supported locale labels were inspected.

| Flow                                 | Evidence                                                                                                                                                                                                                                                                                           |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading / empty / access             | [Loading](./626-assets/mail-loading-light-phone.png), [empty](./626-assets/mail-empty-light-phone.png), [approved access](./626-assets/mail-consent-light-phone.png), [denied](./626-assets/mail-denied-dark-phone.png)                                                                            |
| Approved review / recovery / sharing | [Review](./626-assets/mail-review-light-phone.png), [uncertain outcome](./626-assets/mail-error-light-phone.png), [explicit sharing](./626-assets/mail-share-light-phone.png)                                                                                                                      |
| Mail list and composition            | [Dark desktop](./626-assets/mail-dark-en-1440.png), [Vietnamese phone](./626-assets/mail-light-vi-390.png)                                                                                                                                                                                         |
| Credential settings                  | [German desktop](./626-assets/settings-light-de-1440.png), [Vietnamese dark phone](./626-assets/settings-dark-vi-390.png)                                                                                                                                                                          |
| Calendar / private lifecycle         | [Desktop](./626-assets/calendar-light-en-1440.png), [Vietnamese dark phone](./626-assets/calendar-dark-vi-390.png), [dark editor](./626-assets/calendar-editor-dark-phone.png), [details](./626-assets/calendar-details-dark-phone.png), [canceled](./626-assets/calendar-canceled-dark-phone.png) |

See [API behavior, compatibility and limits](../backend/crm-communications-privacy.md).
This ticket is one incremental draft on the unmerged #650 chain; no epic completion or deployment
is inferred. Normal DCO commit hooks remain required. Aggregate pre-push checks have known baseline
failures; the hook's documented push-only override is disclosed in the PR.
