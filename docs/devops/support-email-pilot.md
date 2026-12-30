# Corely Support email pilot runbook

[Epic #986](https://github.com/Corely-AI/corely/issues/986) ·
[Pilot validation #996](https://github.com/Corely-AI/corely/issues/996)

Use this runbook after the email pilot changes integrate and the release owner
authorizes each live action. Review the
[production release procedure](../../.agents/skills/release/references/app-corely-one-cli.md)
before deploying a production artifact or applying a migration. Keep the
acceptance record in the operator’s private rollout workspace. Attach only
sanitized results and synthetic screenshots to GitHub.

## Release decisions

| Decision       | Record privately before execution                                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deploy         | Environment, authorized API and web targets, release SHA, migrations, backup, rollback artifacts and operator                                     |
| Receive        | Authorized DNS changes solely for the receiving domain `inbound.corely.one`, provider project, webhook destination, workspace and pilot copy rule |
| Test delivery  | Controlled external addresses, permitted message cases, verified outbound sender and authorized reviewers                                         |
| Run the agent  | Named grant, authorized read-only source checkout, allowed operations, scheduler owner, schedule and stop procedure                               |
| Open the pilot | Evidence links, unresolved issues, accountable approver and written sign-off before dispatch to real customers                                    |

Keep the root `corely.one` MX, SPF, DKIM and DMARC, existing Zoho Mail
configuration, and finance receiving domains unchanged throughout. Use a copy
rule scoped to the intended recipient in the approved pilot mail flow. Confirm
that the original still follows its normal delivery path and that the copy
retains the original sender. If the required copy needs a Zoho configuration
change or personal Gmail access, stop and resolve the topology with the release
owner. Keep normal spam controls enabled. The copy may have different coverage
depending on where the upstream provider classifies or rejects the message.

## Baseline and release

1. List the intended pilot recipient and address variants privately. Identify
   the owner of the pilot mail flow and collect the existing route and finance
   receiving configuration from their owners. Record current release versions,
   traffic, database connection binding and migration ledger.
2. Obtain the existing root DKIM selectors from the mail administrator. Use the
   same complete selector list and resolver environment for every capture.
   Record the authoritative record values in the approved DNS provider console
   or a fresh authoritative answer at baseline and after changes. Compare these
   alongside the captures. If only recursive answers are available, verify that
   cached baseline answers have expired and corroborate the new answers before
   accepting the result. With authorization for controlled mail, send one Zoho
   inbound and one outbound
   probe and retain the timestamps, delivery observations and authentication
   results privately. Repeat with the normal pilot recipient and record which
   route delivered each probe. Investigate discrepancies before activation.
3. Keep the raw DNS snapshots in the private record. The example uses a
   placeholder selector and an operator-supplied path outside the repository.

   ```sh
   node scripts/support-email/check-support-mail-dns.mjs capture EXISTING_SELECTOR > "$SUPPORT_PILOT_RECORD/before-dns.json"
   ```

4. Verify the release SHA and tests. Validate the additive migrations in clean
   and upgraded disposable PostgreSQL first. Verify the approved application-schema
   backup can be restored in an isolated database with background processing and
   external delivery disabled. Check representative records and relationships in
   the restored schema and keep the result in the private rollout record. Use the
   [isolated recovery procedure](operational-recovery.md#restore-and-verify-in-isolation).
   Deploy the approved new version
   through the release procedure. Record the deployed API digest and readiness,
   web deployment identity, migration result and rollback targets. Keep
   outbound dispatch disabled. If candidate staging starts background processing,
   verify its behavior against the shared database before staging.
5. Apply only the provider-supplied receiving records for
   `inbound.corely.one` and record their exact identities for rollback. Configure
   the workspace receiver and signed webhook through the approved provider
   account using managed secrets. Send a setup probe and verify the configured
   route. Enable the narrowly scoped copy only after setup verification.

## Local preflight

Run the preflight from the integrated release candidate with Node.js 22, pnpm,
and local Docker. Start disposable PostgreSQL on loopback and create three
empty databases. Set `HELPDESK_TEST_DATABASE_URL` to a database named
`helpdesk_test_996`, `SSO_TEST_DATABASE_URL` to `corely_384_996`, and
`SUPPORT_EMAIL_TEST_DATABASE_URL` to `corely_988_test_996`. Use `127.0.0.1` in
all three URLs and disposable local credentials. From the repository root,
run the following in a POSIX-compatible shell after installing dependencies.

```sh
export NODE_ENV=test OUTBOX_DISPATCH_DRIVER=disabled
DATABASE_URL="$HELPDESK_TEST_DATABASE_URL" pnpm prisma:generate
DATABASE_URL="$HELPDESK_TEST_DATABASE_URL" pnpm prisma:migrate
DATABASE_URL="$SSO_TEST_DATABASE_URL" pnpm prisma:migrate
DATABASE_URL="$SUPPORT_EMAIL_TEST_DATABASE_URL" pnpm prisma:migrate
node --test scripts/support-email/check-support-mail-dns.test.mjs
pnpm exec vitest run --workspace vitest.workspace.int.ts \
  --maxWorkers=1 --minWorkers=1 --testTimeout=20000 \
  support-tickets.int.test.ts cli-scheduled-support.int.test.ts support-email-routing.int.test.ts
pnpm exec vitest run --workspace vitest.workspace.ts support-email-replies support-email-normalization customer-support-notice-schedule support-agent-redaction
node --test scripts/scheduled-support/runner.test.mjs
```

For an upgrade rehearsal, migrate a fourth disposable database from the previous
release checkout. Create a synthetic legacy Helpdesk ticket with an internal
note before applying the candidate migrations to that same database. Verify that
the ticket retains its owner, workspace, version and note visibility, and that
its customer support columns remain empty. Save the before and after migration
counts and the preservation check.

The Helpdesk suite exercises receipt and delivery records, fake-provider
reconciliation, and a proposal notice followed by review and exact approval.
The scheduled CLI suite checks actual API routes with a test keyring and local
records. The [runner drill](../backend/scheduled-support-investigation.md#offline-synthetic-drill)
uses a synthetic CLI fixture at that contract and an isolated Docker
investigator. Run it with `node:22-alpine` already available locally. Check
the saved revision and replay results, then verify that grant revocation stops
the run and leaves manual review available.

For browser verification, use a test-harness API and Backoffice on loopback
with disposable data. Follow the [reviewer notice setup](../backend/support-email-setup.md#reviewer-notifications)
and the [synthetic evidence and test settings](../tasks/996-support-email-pilot-validation.md#browser-evidence).
Review the saved edit and confirmation on desktop, then check stale draft
recovery, uncertain delivery, and denied access on a narrow screen. Record the
source revision, case results and fixture boundaries for the release owner.

## Controlled acceptance

Record a case identifier, time, expected result, observed result and private
evidence location for each row. Correlate timestamps and identifiers across
the upstream delivery, provider event, receipt, ticket and outbound records.

| Case                                       | Expected result                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Blank-subject message and screenshot       | Normal delivery persists. One ticket appears in the intended workspace with original sender and timestamp. The authorized operator can inspect the private image.                                                                                                                                                           |
| Non-English message                        | Text is preserved. The suggested reply uses the customer’s language and shows uncertainty when the evidence is insufficient.                                                                                                                                                                                                |
| Duplicate event and delayed receipt replay | The conversation, version and attachment count change once. Retrying interrupted retrieval resumes the same receipt.                                                                                                                                                                                                        |
| Spam-classified copy                       | Both upstream classification and downstream receipt or upstream rejection are observable. The copy reaches quarantine when available. It stays outside agent work until authorized release. Unexplained missing copies alert the operator.                                                                                  |
| Follow-up during investigation             | The follow-up appends once, reopens applicable work and makes the older proposal unusable.                                                                                                                                                                                                                                  |
| Daily read-only agent                      | The grant selects only eligible redacted conversations. The private proposal identifies source revision, freshness and uncertainty. The reviewer receives a content-free notification.                                                                                                                                      |
| Explicit approval to a controlled address  | The reviewer sees and edits the final text, sender and recipient. One authorized confirmation delivers exactly that body once. No admin note or private source evidence reaches the controlled address.                                                                                                                     |
| Approved CC and recipient removal          | Only the controlled customer and approved CC addresses receive one copy each. An address removed before confirmation receives none. A reply to the approved message stays on the original ticket and the CC copy creates no intake loop or new ticket.                                                                      |
| Empty CC and restored defaults             | In the local fake-provider harness, clear CC for a reply and confirm that the customer is the only recipient. After the controlled pilot cases, restore the previous workspace defaults and verify the saved settings.                                                                                                      |
| Uncertain delivery                         | The queue records the uncertainty and supports recovery without a duplicate send. Test injected uncertainty against the local fake provider.                                                                                                                                                                                |
| Customer follow-up to the approved message | The controlled reply attaches to the original ticket and keeps the normal delivery path.                                                                                                                                                                                                                                    |
| Reviewer or agent revocation               | The former reviewer cannot open the notice or private review. Verify queue and attachment permissions separately. If the person must lose those paths, revoke their separate operator or workspace access and confirm denial. A revoked agent cannot continue. An authorized operator can still handle the ticket manually. |

Use controlled recipients for the approved To and CC fields and keep real
customer sending gated on pilot sign-off. Save the prior workspace CC defaults.
Use separate controlled mailboxes for the customer, the retained CC and the
removed CC. Inspect the final confirmation, compare the body and receipt count
across the customer and retained CC mailboxes, and check the removed mailbox
and sender event record. Compare the ticket and receipt counts before sending,
after sending and after the customer's controlled follow-up. Restore the prior
defaults and verify them after reloading workspace settings.

Assign an operator to compare the controlled upstream deliveries and spam or
rejection events with webhook receipts, including quarantine. Record the
expected receipt window beforehand. Notify the assigned operator if an expected
copy is missing after that window and pause activation while reconciling the two
paths. Record each upstream rejection or copy-rule limitation privately.

Capture synthetic desktop and phone review evidence covering the approved text,
stale draft handling and delivery recovery. Never post raw headers or private
ticket or source content.

## Compare and roll back

Repeat the DNS capture with the same selectors and compare the results.

```sh
node scripts/support-email/check-support-mail-dns.mjs capture EXISTING_SELECTOR > "$SUPPORT_PILOT_RECORD/after-dns.json"
node scripts/support-email/check-support-mail-dns.mjs compare "$SUPPORT_PILOT_RECORD/before-dns.json" "$SUPPORT_PILOT_RECORD/after-dns.json"
```

The comparison verifies the captured DNS record sets. Confirm the authoritative
root records as described in the baseline step before accepting a match. Verify existing Zoho and
finance routing separately against the private baseline and repeat the controlled
Zoho inbound and outbound and normal pilot delivery probes. Investigate any
unexpected DNS or routing difference, lost copy, mistaken recipient or duplicate
delivery. Stop rollout before further customer-facing traffic.

Rehearse the following stop actions in the authorized environment and record
timestamps and results.

1. Disable outbound dispatch and pause the external job. Revoke its scheduled
   grant if compromise or unexpected access is suspected. Reconcile any
   in-flight send against provider status before considering a retry.
2. Disable the new pilot copy and keep the original recipient path. Reconcile
   known in-flight receipts before pausing the receiver and webhook.
3. Remove only provider records added under `inbound.corely.one` for this
   rollout. Verify root DNS, existing Zoho inbound and outbound, and normal pilot
   delivery again.
4. If restoring the previous API or web artifact, use the release procedure and
   verify compatibility with the deployed schema and stored customer records.
   Preserve existing mail, tickets, receipts, review history and audit evidence.

Record the final release windows and artifacts, all passed and failed cases,
monitoring owner, rollback results, scope still disabled and explicit pilot
sign-off. Keep #996 open when live evidence or sign-off remains outstanding.
