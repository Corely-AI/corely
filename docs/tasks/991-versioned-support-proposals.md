# #991 Versioned customer support reply proposals

[#991](https://github.com/Corely-AI/corely/issues/991) is part of [#986](https://github.com/Corely-AI/corely/issues/986). The branch stacks on #990's approved-reply implementation. The final target is `development`.

## Workspace controls and reviewer flow

Enable agent reply proposals under Workspace Settings, Customer support. The switch is off by default. A designated reviewer with the customer support review permission can open a proposal, inspect its private evidence, save an edited reply, return it with investigation instructions, discard it, or take it over manually. The manual email composer is available whenever the existing email delivery controls permit it. The Knowledge tool remains available on demand.

Confirming a current proposal shows the exact sender, To and CC recipients, subject and reply text. The same CC control applies to the proposal and manual composer. An explicit reviewer CC selection is saved with the conversation when the reviewer requests another investigation. Clearing every address remains in effect when a new proposal arrives and the reviewer reopens it. Workspace defaults stay available for new conversations. Approval queues the existing #990 delivery command, and the reply history records whether the original suggestion was used or edited. An insufficient-evidence proposal records a reason and leaves the response clock running. A newly applied customer message makes the prior draft read-only. Ticket assignment, priority, status changes while open, and private notes keep the draft eligible. A provider-accepted reply retires the prior draft for that message. The reviewer can still return it for investigation or take it over manually. If another reviewer saves first, the panel preserves unsaved text and displays the latest saved draft for comparison. The reviewer can load the latest draft or keep their own text before making a separate Save decision. Ordinary typing keeps the conflict unresolved. Private-note and ticket-version refreshes preserve unsaved proposal text, manual reply text, and CC in the same conversation.

## Storage and recovery

Issues owns the revisions, submission receipts and approval receipts in tenant- and workspace-scoped extension storage. No schema migration is required. Freshness uses a separately stored private revision anchor, so older readers can still parse the existing revision JSON. Revisions created without an anchor use the ticket-version check. The customer ticket lock serializes submissions, edits and confirmation. A successful confirmation records the reply, disposition, audit and outbox work in the same transaction. Private evidence and drafts stay in the guarded review route. Audit and review events carry only identifiers and state metadata.

To pause new submissions, clear the workspace switch. Existing proposals remain available to designated reviewers. To stop email sending, use the separate #990 delivery pause and recovery controls. Preserve the revision and approval records when rolling back. [Email setup and recovery](../backend/support-email-setup.md#human-confirmed-replies)

## Verification

- Built the updated API and Backoffice images locally. API and gate checks used isolated Docker PostgreSQL 17 with the inherited migrations applied. The production Backoffice connected to the dedicated local API.
- Sixteen PostgreSQL cases, ten fake-provider reply cases and six normalization cases cover a single review transition, private evidence, stale submissions, parallel edits, retained edits, lost authorization, exact approval, and replay.
- Chromium exercised the real reviewer HTTP endpoints against disposable data at 1440 × 900 and 390 × 844. It covered unsaved proposal text, manual reply text and CC surviving a private note, a saved edit, a cleared CC selection through regeneration and reload, exact To and CC confirmation and a Pending reply, read-only stale draft recovery, returning with instructions, insufficient evidence, and manual fallback with proposals switched off and the proposal request held open. The browser also verified that a concurrent save keeps an unsaved draft blocked until the reviewer explicitly chooses to keep it. Browser setup seeded the accepted mail and trusted proposal. PostgreSQL tests exercised their application entry points.
- API and Backoffice TypeScript checks, targeted ESLint and Prettier, and the architecture check passed.
- The API container used an internal network and disabled worker polling. The browser approval queued an outbox record with synthetic email details. No production service or provider was contacted.

## Synthetic screenshots

- [Desktop comparison after another reviewer saves a draft](./991-versioned-support-proposals-assets/desktop-concurrent-edit.jpg)
- [Desktop review with private evidence and the saved edit](./991-versioned-support-proposals-assets/desktop-proposal.jpg)
- [Phone confirmation with the exact outgoing reply and recipients](./991-versioned-support-proposals-assets/phone-confirmation.jpg)
- [Phone recovery after a new customer message](./991-versioned-support-proposals-assets/phone-stale-recovery.jpg)
