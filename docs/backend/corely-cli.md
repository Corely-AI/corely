# Corely CLI

Identity issues Corely CLI sessions through the existing central browser sign-in.
A one-use authorization code binds to the CLI's proof key, state, and loopback
port. The CLI stores the resulting credential in the OS credential store.
CLI logout revokes that credential independently. Central account revocation
continues to apply to its sessions. Workspace commands list current memberships.

## Pilot setup

Enable `CORELY_CLI_AUTH_ENABLED=true` on the API alongside an existing
`CORELY_SSO_ENABLED=true` configuration. The Corely sign-in origin must route
`/sso/cli/*` through the same HTTPS ingress as the existing `/sso/*` routes.
The flag defaults to false. Disabling it blocks CLI requests. The flow uses the
existing Identity SSO tables.

### Production on app.corely.one

For a CLI-only rollout, configure the production API with
`CORELY_SSO_ENABLED=true`, `CORELY_CLI_AUTH_ENABLED=true`, and
`CORELY_SSO_REGISTRATIONS={"loginOrigin":"https://app.corely.one","apps":[]}`.
This keeps focused browser app registrations empty. Verify the Identity SSO
migrations, current sender configuration, and private `CORELY_SSO_SECRET`
before enabling these flags. Set the same private `CORELY_SSO_PROXY_KEY` on
the API and the Vercel project's production runtime. Keep the key out of
browser build variables and deployment metadata.

The production web middleware forwards `/sso/cli/*` and the central browser
routes used by the handoff. `/login?request=…` renders the existing SSO screen.
Ordinary `/login` redirects to `/auth/login`.

When the browser already has a Corely session, sign-in skips the login screen and shows a
confirmation page with a **Continue to Corely CLI** button. The API serves that page with
`Referrer-Policy: same-origin` and a `form-action` that names the CLI's loopback listener.
The middleware passes `same-origin` through from the API and keeps `no-referrer` on every
other response. See [SSO limits and security controls](sso.md#limits-and-security-controls).

After rolling out both surfaces, use `CORELY_URL=https://app.corely.one`
for the commands below. Verify browser sign-in, return to the terminal, and an
authenticated workspace list. In a CLI-only rollout, disable both SSO and CLI
sign-in flags together when rolling back.

## Package installation and sign-in

Install a published version with Node.js 22.19 or newer.

```sh
npm install --global corely-cli
corely --version
```

Set `CORELY_URL` to the HTTPS origin of the Corely sign-in page, then run the CLI.

```sh
corely auth login
corely workspaces list
corely whoami --workspace <workspace-id> --json
corely auth logout
```

Sign in from an interactive terminal with a browser on the same device.
The CLI selects the sole accessible workspace automatically. For multiple
workspaces, pass an ID or an unambiguous slug. Commands with `--json` emit one
result and return a nonzero exit code on failure.

### Session lifetime

A CLI session lasts 12 hours from `corely auth login`. There is no idle limit, and
using the CLI doesn't extend the session. `corely auth login` and `corely whoami`
show when it expires. With `--json`, `whoami` returns `data.session.expiresAt` as a
UTC timestamp, or `null` if the expiry is unavailable, for example on an older
server. An expired session requires another interactive sign-in.

The session keeps its 12 hours when the browser session that approved it times out.
It ends early when you run `corely auth logout`, sign out of that browser session,
change your password, or lose team access. CLI activity doesn't keep the browser
session active.

After that browser session times out, signing in again starts a new one. Signing out
of the new session doesn't end the CLI session. Run `corely auth logout` to end it. If
you no longer have the device, change your password.

## Publish a release to npm

Use the source revision recorded for the release, Node.js 22.19 or newer, and
the pnpm version pinned in the repository. Sign in with an npm account
authorized to publish `corely-cli`. Complete npm's browser authentication and
2FA prompts when requested.

From the monorepo root, build and pack the version in `apps/cli/package.json`.

```sh
pnpm --filter 'corely-cli...' install --frozen-lockfile
pnpm --filter @corely/contracts build
pnpm --filter corely-cli build
pnpm --filter corely-cli pack --pack-destination "$PWD"
cli_version=$(node -p "require('./apps/cli/package.json').version")
npm publish "./corely-cli-${cli_version}.tgz" --dry-run
```

Inspect the dry-run listing for the executable under `dist/`, `dist/LICENSE`,
`README.md`, and `package.json`. Install that tarball in a clean environment
and run `corely --version` and `corely --help` before publishing.

```sh
npm login --registry https://registry.npmjs.org/
npm whoami --registry https://registry.npmjs.org/
cli_version=$(node -p "require('./apps/cli/package.json').version")
npm publish "./corely-cli-${cli_version}.tgz"
npm view "corely-cli@${cli_version}" version dist.integrity --registry https://registry.npmjs.org/
```

Verify installation by name in a clean environment. Record the source commit,
version, registry integrity, and verification result in the release ticket.
npm reserves each published name and version permanently. Bump the version
for subsequent releases.

## CRM CSV imports

CRM import commands require an explicit workspace ID or slug. They use the signed-in user's
current CRM permissions and the same preview and background import as Backoffice. A production
installation needs the CRM CLI ingress and API support deployed for these commands.

```sh
corely crm imports upload ./people-001.csv --workspace demo-crm
corely crm imports preview <import-id> --workspace demo-crm
corely crm imports status <import-id> --workspace demo-crm
corely crm imports rows <import-id> --workspace demo-crm
corely crm imports apply <import-id> --workspace demo-crm --preview-version 1 --yes
corely crm imports status <import-id> --workspace demo-crm
```

Upload returns the import ID. Preview and apply both queue background work. Wait for `READY`
before reviewing the preview, and pass the version reported by `status` to `apply`. Check the
final counts when status becomes `COMPLETED` or `PARTIAL`. Use `rows --offset` with the returned
`nextOffset` to inspect additional row results. Use `list` to recover an import ID. Before sending
an upload, the CLI prints any generated `--upload-key` to stderr, including in `--json` mode.
Reuse that key with the same file and options if an upload fails or its response is lost.
An import key has 1 to 128 characters, without line breaks or characters outside Latin-1.
Running `preview` again with the same mapping reuses an in-progress or ready preview.
All subcommands support `--json`.

The default destination is People. Use `--destination COMPANIES`, `LEADS`, or `DEALS` on
upload for other destinations. Preview recognizes CSV headers named after CRM fields, such as
`displayName,email,phone,notes`. It matches people, companies and leads by email and deals by
`recordId`, skipping existing matches. Upload detects the delimiter by default.

Use `preview --mapping ./mapping.json` for renamed headers, other duplicate policies, or date
and decimal formats. Field indexes start at zero. For example, an email in the first column and
a name in the second use this mapping.

```json
{
  "fields": { "email": 0, "displayName": 1 },
  "match": "EMAIL",
  "duplicates": "SKIP"
}
```

Each file can contain up to 1,000 data rows and 1 MiB. See [CRM CSV imports](crm-imports.md)
for permissions, supported matching strategies, and retention.

## CRM records

The CLI supports commands for accounts, people and companies (`identities`), leads, deals,
pipelines, saved deal views,
activities, notes, meetings (`calendar`), communications, mailboxes, sequences, custom fields,
exports, favorites, search, reports, and CRM AI tools. Run `corely crm --help` for the full list.
Contact filters, segments, suppressions, and batch email have [dedicated
commands](#crm-contacts-segments-and-batch-email).

```sh
corely crm <resource> <action> [<id>...] --workspace <id-or-slug>
  [--data <json | @file | ->] [--query key=value] [--output <file>]
  [--idempotency-key <key>] [--yes] [--json]
```

```sh
corely crm deals list --workspace demo-crm --query status=OPEN
corely crm deals get <deal-id> --workspace demo-crm
corely crm deals move-stage <deal-id> --workspace demo-crm --data '{"newStageId":"<stage-id>"}'
corely crm identities list --workspace demo-crm --query kind=ORGANIZATION --query q=Acme
corely crm leads create --workspace demo-crm --data @lead.json
corely crm exports download <export-id> --workspace demo-crm --output ./deals.csv
```

Each action calls the same API route as Backoffice and uses the signed-in user's current CRM
permissions, app enablement, and workspace membership. `--data` takes a request body as
an inline JSON object, `@path` for a JSON file, or `-` for stdin, in the shape the route's schema in
`packages/contracts/src/crm` expects. The CLI fills record IDs into the path and the selected
workspace into workspace-scoped routes. When the API rejects a request, the CLI shows the
API's reason.

Some actions are deduplicated by the API: creating deals, activities, and people or companies,
moving a deal's stage, and every action whose body takes an `idempotencyKey` (meetings, custom
fields, exports, merges, notes, favorites, pipelines, saved views, board edits, import
resume or cancel, lead field and link changes, and mailbox review, send, share, and policy changes). For these, the CLI sends the `X-Idempotency-Key` header and fills in the
body's `idempotencyKey` where required. It uses `--idempotency-key`, otherwise the `idempotencyKey` in
`--data`, otherwise a generated key that it prints to stderr before sending. Rerun with the same
key and request body if the response is lost. Keys can contain 1–128 letters, digits, or
`_.:-` characters. Passing two different keys is an error.

Other actions, such as creating leads, accounts, or sequences, logging or sending
communications, and applying follow-ups, are not deduplicated. The CLI rejects
`--idempotency-key` for them and never retries them. If one fails without a clear answer from
Corely, the CLI reports `OUTCOME_UNKNOWN`: check whether it was applied before running it again.

AI actions (`crm ai ...` and `crm channel-templates generate`) run the model while you wait.
The CLI waits up to 60 seconds and the `app.corely.one` ingress up to 55 seconds, and neither
retries them. The ingress host must allow requests that long.

Actions that can't be undone or that reach people require `--yes`: sending email from a
mailbox, sharing a mailbox message, changing mailbox access, queuing a communication,
enrolling in a sequence, logging a deal message, merging or archiving identities, applying
follow-ups, deleting templates or saved views, removing note attachments, converting leads,
closing deals, and cancelling meetings, imports, or exports. Downloads
(`exports download`, `imports errors`, `notes download`) need
`--output` and never overwrite an existing file.

The API accepts CLI sessions only on controllers that opt in with `CliSessionGuard`: the CRM
controllers and the two [expense receipt](#expense-receipts) routes for upload and list. The
`app.corely.one` ingress forwards `/sso/cli/crm/*` paths made of plain segments to the API's
`/crm/*` routes. It forwards no cookies and no browser origin. Webhooks and internal sequence
runners are not available to the CLI.

### Edit a lead and add a timeline note

These commands require Corely CLI 0.2.0 or later and an instance running the
lead editing API. Run `corely --version` to check your install and
`corely crm leads --help` to see lead and timeline actions.

Fetch the lead first. Use its `linkVersion` for an edit and read it again before
the next edit. Replace the sample versions, status, title, and IDs below with the
values from your workspace.

```sh
corely crm leads get <lead-id> --workspace demo-crm --json
corely crm leads update <lead-id> --workspace demo-crm \
  --data '{"linkVersion":0,"fields":{"firstName":"Avery","email":"avery@example.test","companyName":"Acme"}}'

corely crm leads get <lead-id> --workspace demo-crm --json
corely crm identities list --workspace demo-crm --query kind=ORGANIZATION --query q=Acme
corely crm leads update-links <lead-id> --workspace demo-crm \
  --data '{"linkVersion":1,"title":"Current inquiry title","companyId":"<company-id>"}'
corely crm leads update-status <lead-id> --workspace demo-crm \
  --data '{"expectedStatus":"NEW","status":"QUALIFIED"}'

corely crm activities create --workspace demo-crm \
  --data '{"type":"NOTE","leadId":"<lead-id>","subject":"Enrichment","body":"Verified the company name."}'
corely crm leads get <lead-id> --workspace demo-crm --json
corely crm timeline get lead <lead-id> --workspace demo-crm --query filter=NOTE --json
```

`leads update` accepts `title`, `firstName`, `lastName`, `email`, `phone`, and
`companyName` in `fields`. Omit a field to keep its value or send `null` to clear it.
`companyName` is free text. Use `update-links` to attach an existing company or person.
Copy the current `title` into that request, using `null` if the lead has no title. Omit
`personId` or `companyId` to keep that link, or pass `null` to unlink it.

Field and link edits apply to open leads. Both use a UUID retry key, which the
CLI generates if you omit it. If a request conflicts, fetch the lead, review the
current fields, links and status, and use a fresh key for the revised edit.
Lead edits and status changes need `crm.deals.manage`. Linking also needs
`party.customers.read`. Adding a timeline note needs `crm.activities.manage`
and `crm.deals.read`. Reading the timeline needs `crm.activities.read` and
`crm.deals.read`.

### Email a customer

Email goes out only through a CRM mailbox (`crm mailboxes`), which sends with a mail
connection: the tenant's own Resend, Gmail, or Microsoft 365 connection. The Corely tenant
(`CORELY_TENANT_ID` on the API) can instead use Corely's own email configuration
(`RESEND_API_KEY`, `RESEND_FROM`, `RESEND_REPLY_TO`): in Backoffice, open **CRM Email
settings** and turn on **Use Corely's email configuration**. No other tenant sees that option,
and the API rejects it for them when a connection is saved and again on every send.
Connections are set up in Backoffice; the CLI does not manage them. To use Gmail or Microsoft
365, choose the provider in **CRM Email settings**, select **Connect**, and sign in with the
account the mailbox should send from; then add the mailbox and approve its access. A Gmail
account connected this way only sends, so syncing its mailbox fails. Access
tokens refresh automatically and keep that approval. If the provider revokes consent, sending
fails with `Integrations:ReconnectRequired` until someone reconnects the same account in
Backoffice and reviews mailbox access again. The server operator configures the Google and
Microsoft OAuth clients (see [CRM communications privacy](./crm-communications-privacy.md)).

```sh
corely crm mailboxes accessible --workspace demo-crm
corely crm mailboxes review <mailbox-id> --workspace demo-crm \
  --data '{"to":["buyer@example.com"],"subject":"Your offer","text":"Hello"}' \
  --idempotency-key offer-2026-12-19
corely crm mailboxes send <mailbox-id> --workspace demo-crm --yes \
  --data '{"to":["buyer@example.com"],"subject":"Your offer","text":"Hello"}' \
  --idempotency-key offer-2026-12-19
corely crm mailboxes delivery-status <mailbox-id> --workspace demo-crm \
  --data '{"idempotencyKey":"offer-2026-12-19"}'
corely crm mailboxes share <mailbox-id> <message-id> --workspace demo-crm --yes \
  --data '{"target":{"type":"party","id":"<customer-id>"}}'
```

`review` checks the message against the mailbox's access policy without sending it. `send`
needs `--yes`, which the CLI passes to the API as the message's approval; use the same key for
`review`, `send`, and `delivery-status`. Rerunning `send` with the same key and message never
sends a second email. `share` adds the sent message to a customer, lead, or deal timeline.
Sending needs the `crm.mail.send` and `crm.activities.manage` permissions and send access in
the mailbox's policy.

Neither `send` nor batch email delivers to an address on the workspace's suppression list.

`crm communications send` only marks a drafted communication as queued in the CRM timeline; it
does not deliver email.

To deliver a saved email draft without re-entering the message, use the draft ID returned by
`crm communications draft` (requires Corely CLI 0.4.0 or later):

```sh
corely crm mailboxes review-draft <mailbox-id> <draft-id> --workspace demo-crm --json
corely crm mailboxes send-draft <mailbox-id> <draft-id> --workspace demo-crm --yes \
  --data '{"idempotencyKey":"<key from review>","expectedReceiptVersion":1}'
```

Replace the version in the example with `receipt.version` from the review. The review shows the
sending mailbox, recipients, subject and message. Email permission and suppression are checked
before approval and again before delivery. The original CRM activity becomes Sent after provider
acceptance. If delivery is uncertain, check `crm mailboxes delivery-status` with the same review key
before retrying. Once the provider accepts the email, both draft commands return delivery status.
Open the sent message through a mailbox you can read. If status is `ACCEPTED`, use the current
receipt version to finish recording with `send-draft`. Saved attachment records need an
attachment-capable delivery workflow.

## CRM contacts, segments and batch email

These commands take named flags instead of `--data`. Each requires `--workspace <id-or-slug>`
and supports `--json`. They use the signed-in user's CRM permissions: reading contacts and
segments needs CRM read access, recording email permission and managing suppressions needs
`crm.audience.manage`, and batch email needs the batch and send permissions plus send access to
the mailbox.

```sh
corely crm contacts list [--kind INDIVIDUAL|ORGANIZATION] [--q <text>] [--tag <tag>]...
  [--match any|all] [--field <key=value>]... [--permission OPT_IN|EXISTING_CUSTOMER|NONE]...
  [--count] [--cursor <cursor>] [--page-size <1-100>]
corely crm contacts permission show <id>
corely crm contacts permission set <id> --basis <basis> --source <text> --reason <text>
  [--granted-at <date>] [--idempotency-key <key>]
corely crm segments list
corely crm segments create --name <name> [--description <text>] [contacts list filter flags]
  [--idempotency-key <key>]
corely crm segments show <id>
corely crm suppressions list [--q <text>] [--reason UNSUBSCRIBED|HARD_BOUNCE|COMPLAINT|MANUAL]
  [--cursor <cursor>] [--page-size <1-100>]
corely crm suppressions add <email> [--note <text>] [--idempotency-key <key>]
corely crm batches create --mailbox <id> --segment <id> --subject <text>
  [--text <text | @file>] [--html <html | @file>] [--rate <1-120>] [--idempotency-key <key>]
corely crm batches preview <id> [--contact <id>]
corely crm batches send <id> --yes --audience-fingerprint <fingerprint> [--idempotency-key <key>]
corely crm batches status <id>
```

The contact filter flags build the same query as the Backoffice contact list
(`crmContactFilterToQuery` in `packages/contracts/src/crm/audience.schema.ts`), so the CLI and
Backoffice select the same contacts. Repeat `--tag`, `--field`, and `--permission` for several
values; `--match all` requires every tag. `--field plan=pro` matches a custom field value
exactly. `--permission NONE` also matches contacts without a recorded permission. `--count`
prints only the number of matching contacts. Use `--cursor` with the returned `nextCursor` for
the next page.

```sh
corely crm contacts list --workspace demo-crm --tag customer --permission OPT_IN --count
corely crm contacts permission set <party-id> --workspace demo-crm --basis OPT_IN \
  --source "Webinar sign-up form" --reason "Opted in at the December webinar" --granted-at 2026-12-01
corely crm segments create --workspace demo-crm --name "Opted-in customers" \
  --tag customer --permission OPT_IN
corely crm batches create --workspace demo-crm --mailbox <mailbox-id> --segment <segment-id> \
  --subject "Our winter schedule" --text @message.txt
corely crm batches preview <batch-id> --workspace demo-crm
corely crm batches send <batch-id> --workspace demo-crm --yes --audience-fingerprint <fingerprint>
corely crm batches status <batch-id> --workspace demo-crm
```

Only contacts whose email permission basis is `OPT_IN` or `EXISTING_CUSTOMER`, who have an email
address, and whose address is not suppressed receive batch email. `segments show` and
`batches preview` report how many contacts may be emailed and why the others may not.
`batches create` only drafts the message; list mailbox IDs with `crm mailboxes accessible`. Message text and
HTML can use the merge fields `{{firstName}}`, `{{lastName}}`, `{{displayName}}`, `{{email}}`,
`{{companyName}}`, and `{{unsubscribeUrl}}`, optionally with a fallback such as
`{{firstName|there}}`.

Review the output of `batches preview` and pass its `audienceFingerprint` to
`batches send --yes --audience-fingerprint`. If audience membership, addresses, or
eligibility change, preview and review the batch again before sending. The CLI reports how
many messages were queued and how many contacts were skipped. Use `batches status` to
follow background delivery.

Commands that change data (`permission set`, `segments create`, `suppressions add`,
`batches create`, `batches send`) are deduplicated by Corely. They use `--idempotency-key` or a
generated key that the CLI prints to stderr before sending, and report `OUTCOME_UNKNOWN` with
that key when Corely does not confirm the result. Rerun with the same key and flags. A rerun of
`batches send` without a key stops when the batch is no longer a draft. `batches preview` is
never retried automatically.

## Classes

Requires Corely CLI 0.4.0 or later.

A tutor can set up a program and run a class from the terminal. The Classes app must be enabled
for the organization; otherwise the commands answer that it is not enabled. Each command requires
`--workspace <id-or-slug>` and supports `--json`. Run `corely classes --help` for the full list.

```sh
corely classes <resource> <action> [<id>...] --workspace <id-or-slug>
  [--data <json | @file | ->] [--query key=value] [--idempotency-key <key>] [--yes] [--json]
```

The resources are `programs`, `groups` (class groups), `sessions`, `students`, `enrollments`,
`attendance`, `milestones` and `resources`.

```sh
corely classes programs create --workspace demo-school --data @program.json
corely classes programs get <program-id> --workspace demo-school
corely classes programs create-group <program-id> --workspace demo-school --data @group.json
corely classes students create --workspace demo-school --data '{"displayName":"Mai Tran","email":"mai@example.test"}'
corely classes students list --workspace demo-school --query q=mai
corely classes enrollments create --workspace demo-school \
  --data '{"classGroupId":"<group-id>","studentClientId":"<student-id>","payerClientId":"<student-id>"}'
corely classes sessions list --workspace demo-school --query classGroupId=<group-id>
corely classes sessions update <session-id> --workspace demo-school --data '{"notes":"Covered the perfect tense"}'
corely classes attendance set <session-id> --workspace demo-school --data @attendance.json
corely classes milestones set-completion <milestone-id> <enrollment-id> --workspace demo-school \
  --data '{"status":"PASSED","score":72,"feedback":"Letter structure is sound."}'
```

A program file holds the course outline. Session templates become sessions and milestone
templates become milestones when a class group is created from the program with
`generateSessionsFromTemplates`.

```json
{
  "title": "Exam preparation B1",
  "levelTag": "B1",
  "sessionTemplates": [
    {
      "index": 1,
      "title": "Reading: notices and adverts",
      "defaultDurationMin": 90,
      "type": "LECTURE"
    },
    { "index": 2, "title": "Writing: a semi-formal email", "defaultDurationMin": 90, "type": "LAB" }
  ],
  "milestoneTemplates": [{ "index": 1, "title": "Mock exam: reading", "type": "ASSESSMENT" }]
}
```

Each action calls the same API route as Backoffice and uses the signed-in user's classes
permissions and workspace membership. `--data` takes the request body in the shape the route's
schema in `packages/contracts/src/classes` expects. A program stores an outline only. Lesson
text, exercises and answer keys are not part of it.

The API deduplicates the create actions and `attendance set`. For those the CLI sends a retry
key, prints a generated one to stderr, and accepts your own with `--idempotency-key`. The
records and the retry result are saved together, so repeating a command with the same key
returns the first result, or starts again if the first request failed. A key applies within the
workspace it was used in; for `students create` it applies to your account across the tenant.
Other writes are sent once. Deleting a program, milestone or resource needs `--yes`.

Billing settings, billing runs, month locks, enrolment billing plans, invoice generation and
applications are not available from the CLI. Use Backoffice for those.

`students create` adds a person with the student role, so the student appears on the Students
screen and in the class group's student picker. `students list` takes `--query q=<text>` and
`--query includeArchived=true`. `students get` and `students update` answer "not found" for a
record that is not a student. These four actions use the customer permissions
(`party.customers.read` and `party.customers.manage`) and need the Parties app enabled. `--data`
follows `student-input.schema.ts` in `packages/contracts/src/customers`. A student is a person, so
`kind: "ORGANIZATION"`, `organizationName`, `industry` and `vatId` are refused; a `role` in the
body is ignored. Archiving, guardians, the primary payer and every other customer record stay in
Backoffice.

`enrollments create` takes the student's and payer's record IDs. Use the `id` that
`students create` or `students list` returns. The payer can be the student. Do not use
`corely crm identities create` for students: it creates a contact without the student role.

A production installation needs the classes CLI ingress and API support deployed for these
commands.

## Expense receipts

These commands require Corely CLI 0.3.0 or later and an instance running the receipt upload
API and ingress route. Each requires `--workspace <id-or-slug>` and supports `--json`.

```sh
corely expenses receipts upload ./parking.pdf --workspace demo-team
corely expenses receipts list --workspace demo-team
```

`upload` adds one PDF, JPEG or PNG file of at most 2 MiB to the signed-in member's
[receipt inbox](./incoming-expense-receipts.md) as their own draft. The member needs
`expenses.read` and `expenses.write` in the workspace. Email forwarding does not have to be
enabled. Corely checks that the file contents match its type and stores the original in
private Documents storage. Forward larger receipts by email.

The command prints the draft's ID and state. Open **Expenses → Emailed receipts** in
Backoffice to fill in the merchant, date, amount, currency and category, and to submit the
expense. `list` shows the receipts in the member's inbox with their state, including drafts
that arrived by email. Workspace reviewers also see unassigned shared receipts. Pass the
returned `nextCursor` with `--cursor` for the next page.

The CLI prints a generated `--upload-key` to stderr before sending, including in `--json`
mode. Rerun with the same key and file if an upload fails or its response is lost. The same
key and file return the draft already created. A key has 1 to 128 letters, digits, dots,
underscores, colons or hyphens. The CLI waits up to 60 seconds and the `app.corely.one`
ingress up to 55 seconds for an upload. The CLI sends an upload once and does not retry it
automatically. If no answer arrives in time, or the answer cannot be read completely, it
reports `UPSTREAM_UNAVAILABLE` and names the key to rerun with.

The `app.corely.one` ingress forwards `/sso/cli/expense-receipts` to the API's
`/expense-receipts` collection route. The API accepts a CLI session only on that route's
upload and list. Receipt settings, single receipts, originals, assignment, editing and
submission reject CLI sessions.

## Finance register and supporting documents

Requires Corely CLI 0.4.0 or later.

Finance commands use the same Corely sign-in and require `--workspace <id-or-slug>`. Select the workspace that owns the record. The register keeps Purchasing, Expenses and claim permissions in effect and includes a cursor for the next page. Use `--status open --overdue` to find outstanding obligations that the owning record marks overdue.

```bash
corely finance register list --workspace accounting --status open --overdue --json
corely finance register get vendor-bill:<bill-id> --workspace accounting --json
corely finance register get claim:<claim-id> --workspace accounting --json
corely finance documents show invoice:<invoice-id> --workspace accounting --json
corely finance documents show expense:manual:<expense-id> --workspace accounting --json
corely finance documents download expense:manual:<expense-id> <file-id> --workspace accounting --output receipt.pdf
```

Register lookups return the owner's record and any available approval, payment or reconciliation history. Supplier readers see the authorized review history and settlement state. Detailed supplier payment references require Purchasing write access. Claim history and bookkeeping follow the claimant and reviewer scopes. Open the document detail to obtain authorized file IDs. For an emailed receipt, use `expense:<receipt-id>`. Downloads save to a new file and keep the short-lived storage URL out of output.

Supporting uploads accept PDF, PNG and JPEG files up to 2 MiB. A supplier bill or ordinary expense must already exist in the selected workspace. The account needs document management and the corresponding owner write permissions. Confirm the upload with `--yes`. If an upload times out, rerun it with the original `--upload-key` to recover its receipt.

```bash
corely finance documents upload supplier:<bill-id> statement.pdf --workspace accounting --yes --upload-key statement-2026-04
corely finance register export <bill-id> --workspace accounting --output accounting.zip --yes --idempotency-key export-2026-04
```

The export uses Purchasing's existing accounting package, accepts up to five supplier bills and reports why any rows were skipped. Use the same key and bill list to retry a batch. Exporting records the filing action through Purchasing.

## Finance payment batches

Requires Corely CLI 0.4.0 or later.

Each Finance batch command requires `--workspace <id-or-slug>` and supports `--json`.
Use `list --cursor <cursor>` to continue from a returned `nextCursor`. `get` reports the
stored batch version, current outstanding balances, and separate review, delivery and
payment states. `UNAVAILABLE` means the server did not supply that review or delivery
state. The returned Backoffice link opens the authorized batch for review and handoff.

```sh
corely finance batches list --workspace demo-finance --json
corely finance batches get 2ebbd21d-6055-49c7-bebd-ecbd42d1cd7a --workspace demo-finance
corely finance batches preview --workspace demo-finance --sources 'BILL:sample-lease,CLAIM:sample-travel'
```

Preview reads current eligibility and holds. It does not reserve anything. Review the
eligible and excluded items and check the totals for each currency. Create only with the
reviewed sources and revisions, using `--yes` and a request key you can reuse if needed.

```sh
corely finance batches create --workspace demo-finance \
  --selection 'BILL:sample-lease@aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' \
  --idempotency-key dec-finance-draft-1 --yes
```

To record a payment already confirmed outside Corely, supply the batch version and each
line's current reconciliation revision from `get`. Use the source's currency and integer
minor units at its displayed scale. References are passed to Corely's payment owner and
are omitted from CLI output. Use `--data @file` or `--data -` to keep references out of
shell history. For example, a synthetic `payment-proof.json` could contain:

```json
{
  "version": 1,
  "actions": [
    {
      "action": "CONFIRM",
      "source": { "kind": "BILL", "id": "sample-lease" },
      "revision": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "date": "2026-12-10",
      "reference": "SYNTHETIC-EXTERNAL-PROOF",
      "amountMinor": 2500,
      "currency": "EUR"
    }
  ]
}
```

```sh
corely finance batches settlement preview 2ebbd21d-6055-49c7-bebd-ecbd42d1cd7a \
  --workspace demo-finance --data '@payment-proof.json' --json
corely finance batches settlement record 2ebbd21d-6055-49c7-bebd-ecbd42d1cd7a \
  --workspace demo-finance --data '@payment-proof.json' \
  --idempotency-key confirmed-proof-1 --yes --json
```

Settlement preview checks current revisions and balances without issuing a write. The
owner rechecks permission, payment evidence, holds, and balance at confirmation. Recording
reports accepted, unresolved and stale results separately. When Corely returns a result,
review current owner facts and retry only unresolved or stale items with fresh evidence as
needed. If the command reports `OUTCOME_UNKNOWN`, inspect the batch and resend the same
input under the original key to recover the result. The CLI sends each write once. A
confirmation command cannot approve requests, send mail, record initiation, change bank
instructions, or transfer funds.

Finance batch exits are `0` for a completed result, `1` for access, server or unknown
outcomes, `2` for usage errors, and `3` for settlement previews or confirmations that need item review. The draft preview returns `0` when it reports a completed result with exclusions.
With `--json`, stdout contains one structured result. Any partial-result diagnostic on
stderr contains no payment references.

Enable the API and ingress routes before providing these commands to operators. Only list,
read, draft preview, draft create, and completed-evidence confirmation are forwarded under
`/sso/cli/finance/cli/payment-batches`. Existing clients keep using their supported routes.
For rollback, remove the new package release or these ingress routes. Drafts and payment
evidence remain accessible to authorized users in Corely.

## Agent grants

Enable `CORELY_CLI_AGENT_GRANTS_ENABLED=true` together with CLI sign-in to
activate agent issuance and execution. The first operation, `workspace.describe`,
returns the authorized workspace name and IDs. The API rechecks the delegating
account and its current workspace manager role for each discovery and execution.

On the agent machine, using a dedicated OS account, run
`corely agent prepare --tenant <tenant-id> --workspace <workspace-id> --json`.
It returns the agent ID and a workspace-bound fingerprint. The secret remains
in that account's OS credential store. Give the manager the agent ID and
fingerprint through a trusted channel. The manager signs in separately and runs:

```sh
corely grants create --tenant <tenant-id> --workspace <workspace-id> \
  --agent <agent-id> --name "Studio assistant" --fingerprint <fingerprint> \
  --operation workspace.describe --minutes 30
corely grants list --tenant <tenant-id> --workspace <workspace-id>
corely grants revoke --tenant <tenant-id> --workspace <workspace-id> --agent <agent-id>
```

The agent uses its own account and prepared agent ID:

```sh
corely capabilities list --tenant <tenant-id> --workspace <workspace-id> --agent <agent-id>
corely capabilities describe workspace.describe --tenant <tenant-id> --workspace <workspace-id> --agent <agent-id>
corely operations run workspace.describe --tenant <tenant-id> --workspace <workspace-id> --agent <agent-id>
```

Grants last up to 60 minutes. To issue access again after expiry or revocation,
prepare a new agent identity. The API stores the fingerprint and grant metadata
in Identity's workspace-scoped extension storage. Revocation retains a record
so an old credential cannot be reauthorized by replaying grant issuance. Remove
obsolete local entries under Corely CLI Agent using the OS credential store.

### Cash bookkeeping through an agent

Enable Requests, People, Cash Management and Accounting in the test tenant.
Use a workspace with a EUR cash register and a configured German EUR ledger.
The signed-in requester needs an active staff profile, `requests.read` and
`requests.own.submit`. Route the Cash bookkeeping template to a different person
with `requests.read` and `requests.review`. To delegate, that reviewer needs
workspace management, `cash.read`, `cash.write` and `accounting.ledger.read`.
To approve, the reviewer needs those Requests, Cash Management and Accounting
permissions plus `accounting.ledger.post`.

Prepare a dedicated agent as above and grant only `bookkeeping.request.read`
and `bookkeeping.cash-entry.draft`. The agent supplies the submitted request ID
and receives its cash activity date, notes, version, workspace registers and
eligible offset accounts. The activity date comes from the signed-in request.

```sh
corely operations run bookkeeping.request.read --tenant <tenant-id> --workspace <workspace-id> \
  --agent <agent-id> --data @request.json --json
corely operations run bookkeeping.cash-entry.draft --tenant <tenant-id> --workspace <workspace-id> \
  --agent <agent-id> --data @proposal.json --json
```

`request.json` contains `requestId`. `proposal.json` contains `requestId`,
`requestVersion`, `registerId`, `movementType`, `amountCents`, `description`,
`counterAccountId` and `taxMode`. This workflow supports `EXPENSE_CASH` using an
Expense offset account and `SALE_CASH` using an Income offset account, both
with `taxMode: "NONE"` to leave tax selection to Cash Management. Amounts are
gross euro cents. Expenses in this workflow have no separate input VAT line.
For cash sales, Cash Management uses the tax profile effective on the activity
date. Configure a tax profile in the workspace before processing sales.
If Cash Management applies the configured German standard VAT code `DE_STD_19`,
Accounting debits Cash for the gross receipt, credits Income for the net amount,
and credits the active `OutputVat` liability account for the tax.

Resending the same proposal returns the pending draft
while the request is still submitted at the same version and the draft is valid.
Drafts expire after one hour. Return and resubmit the request to replace a valid
draft. After the request changes, open it in Requests to see its current status.
Once approved, open **View the Accounting posting** on the request.

Give the returned review path to the assigned reviewer. They sign in to the
same workspace, check the cash draft in Requests, and approve it. Approval
records the cash movement and posts one linked Accounting journal in the same
transaction. The cash movement and journal use the request's activity date.
The approved request links to the posting.
When Cash Management flags a possible duplicate, the reviewer checks the
register and acknowledges a separate cash movement before approving again.

To reverse an approved movement, use **Reverse** on its entry in Cash Management.
The operator needs Cash Management write access and Accounting read and post
permissions. The cash correction and its linked journal reversal post together
on the current open cash day. If the Accounting period is closed, neither is
recorded. Submit a new request to record a replacement movement.

For rollback, disable the agent grant flag to stop issuance, discovery, and
execution. Managers can still inspect and revoke existing grants while CLI
sign-in is available. Revoke outstanding grants before enabling the flag again.

### Scheduled support agents

Requires Corely CLI 0.4.0 or later.

See the [scheduled support operation reference](scheduled-support-cli.md) for request and result formats.

`CORELY_CLI_SCHEDULED_SUPPORT_ENABLED` defaults to `false` and depends on
Corely SSO and CLI sign-in. It is independent of `CORELY_CLI_AGENT_GRANTS_ENABLED`.
Scheduled agents use separate grants. The support module must register and
authorize each requested operation for the workspace before a manager can
create a grant. The support operations themselves are delivered separately.

From a dedicated OS account on the runner, prepare an agent identity. Give the
workspace manager the agent ID and fingerprint over a trusted channel. The CLI
stores the bootstrap secret in the OS credential store for that account and
Corely origin.

```sh
corely agent prepare --scheduled --tenant <tenant-id> --workspace <workspace-id> --json
```

On a separate machine or OS account, the workspace manager signs in and selects
the smallest set of support operations the runner needs. A grant lasts 1–30 days.

```sh
corely grants create --scheduled --tenant <tenant-id> --workspace <workspace-id> \
  --agent <agent-id> --name "Support runner" --fingerprint <fingerprint> --days 7 \
  --operation support.tickets.list --operation support.tickets.read --operation support.reply.propose
corely grants list --scheduled --tenant <tenant-id> --workspace <workspace-id> --json
```

Each scheduled job supplies a UUID and uses it for all commands in that run.
Successive runs keep the grant and use different run IDs. The CLI exchanges the
bootstrap secret for a credential bound to the workspace, run and requested
action. Each execution credential lives at most two minutes and can be consumed
once, including when a command fails. The CLI holds it in memory. There can
be up to eight unexpired outstanding credentials per agent. A retry of a
business request uses a fresh execution credential and preserves the business
operation’s idempotency key when one is required.

```sh
corely capabilities list --scheduled --tenant <tenant-id> --workspace <workspace-id> \
  --agent <agent-id> --run-id <run-uuid> --json
corely operations run support.tickets.read --scheduled --tenant <tenant-id> \
  --workspace <workspace-id> --agent <agent-id> --run-id <run-uuid> \
  --data @ticket.json --json
```

Both credential issuance and execution check the original delegator’s active
access, current workspace manager authority, and the owning module’s current
app and permission policy. The agent can discover only currently authorized
support capabilities. Its grant cannot change scopes, approve or send replies,
change ticket status directly, read mailbox or repository data, or manage grants.
Identity audit events contain agent, workspace, delegator, run, capability and
outcome identifiers. They omit credentials and operation inputs or results.

Renew before expiry as the original delegator. Renewal starts the selected
duration again and invalidates outstanding execution credentials. To rotate the
bootstrap secret, revoke the existing identity and prepare and grant a new one.
Expired and revoked identities cannot be renewed. Remove retired bootstrap
secrets from the Corely CLI Agent credential store in the runner’s OS account.

```sh
corely grants renew --scheduled --tenant <tenant-id> --workspace <workspace-id> \
  --agent <agent-id> --days 7
corely grants revoke --scheduled --tenant <tenant-id> --workspace <workspace-id> \
  --agent <agent-id>
```

For emergency revocation, revoke the grant as a current workspace manager and
stop the affected job. For a service-wide stop, disable
`CORELY_CLI_SCHEDULED_SUPPORT_ENABLED`. Managers can still inspect and revoke
scheduled grants when CLI sign-in is available. Review remaining grants before
reenabling. Manual support and interactive CLI access continue separately.

`AGENT_CREDENTIAL_REQUIRED` means the selected runner account lacks the bootstrap
secret. For `AGENT_ACCESS_REQUIRED`, ask the workspace manager to check the grant,
scope, expiry and revocation. For `ACCESS_DENIED`, check the delegator’s current
workspace and support access and the requested operation. A disabled feature or
unavailable server route returns `NOT_FOUND`. Use `--json` for machine-readable
errors and avoid logging customer data or credential values.

## Finance document routing

Requires Corely CLI 0.4.0 or later.

Use an explicit `--workspace <id-or-slug>` and the current Corely sign-in.

```bash
corely purchasing bills upload ./synthetic-invoice.pdf --workspace demo-team
corely purchasing bills recover <upload-key> --workspace demo-team
corely finance documents preview VENDOR_BILL:<id> --workspace demo-team --json
corely finance documents route VENDOR_BILL:<id> --workspace demo-team --revision <revision> --data @payer.json --yes
corely finance documents submit VENDOR_BILL:<id> --workspace demo-team --revision <new-revision> --yes
```

Use `RECEIPT_DRAFT:<id>` for a source from `corely expenses receipts list`. Replace the
placeholders with IDs and revisions returned by the CLI. The revision is checked
again on the server when confirming a payer or submitting an active draft.
Supply `--data @file` or `--data -` for JSON from stdin. An example decision on a personally paid meal is:

```json
{
  "payer": "PERSONAL_PAID",
  "fields": {
    "merchant": "Synthetic canteen",
    "expenseDate": "2026-03-20",
    "amountCents": 6800,
    "currency": "EUR",
    "category": "MEALS_CLIENT_ENTERTAINMENT"
  },
  "details": {
    "businessPurpose": "Synthetic client working lunch"
  }
}
```

Omitted facts keep the preview suggestions. Use `null` to clear a fact. Amounts
are in the currency's minor units. Payer choices are
`SUPPLIER_UNPAID`, `PERSONAL_PAID`, `COMPANY_PAID`, `UNKNOWN`, `DISPUTED`,
and `MIXED`. The latter three place the original on hold. Supplier references
use `fields.supplierPartyId` and are checked by Purchasing. An optional
`details.claimantUserId` must identify the signed-in employee when routing a
personal claim. Authorized reviewers can first assign a receipt in Backoffice.
The `details.meal` object accepts `participants` and `occasion` for company-paid
client meals. For personal meals the claim stores category and business purpose.

Supplier CLI upload accepts XML, PDF, PNG, and JPEG up to 3 MiB to fit within the Backoffice multipart request limit. Existing expense receipt upload and list use their current
2 MiB limit and retry keys. A supplier upload key identifies the file contents
within the selected workspace. The CLI writes generated keys to stderr and
makes one attempt per write. Query `purchasing bills recover <upload-key>` after
an uncertain response. If the upload is still pending, check again or repeat
with that key and the same file. After uncertain routing, inspect a fresh
preview and retry unchanged revisions with the original input and key. To
recover an uncertain submission, use its original revision and idempotency key.
If the retry conflicts, check the linked owner record for the outcome before
making a new decision.

The supplier-unpaid, personal-paid and company-paid routes hand the restricted
original to an owner draft. `UNKNOWN`, `DISPUTED` and `MIXED` put the original
on hold without creating a draft. `CORRECTION_REQUIRED` directs you to the owning
app to correct a locked source or draft.
Run a new preview before `finance documents submit`. The owner applies its
normal review policy, required fields and permissions. In Purchasing, submit
requires a configured review flow. The CLI does not offer approval, settlement,
or fallback to a direct approval path. Company-paid records use the existing
expense review and reconciliation path.

With `--json`, stdout contains one result and stderr carries retry keys.
Exit code 0 indicates success, 2 indicates invalid command usage, and 1 indicates
a request, access, or state error. Enable the compatible API and CLI ingress before
distributing the updated client. Older servers return an unsupported command or
unavailable record error for new paths. Rollback can leave the original receipt
commands and native owner forms available.

## Finance inbox

Requires Corely CLI 0.4.0 or later.

The CLI finance inbox is a read-only view over the same workspace authorization and owner summaries as the Backoffice inbox. Select the workspace explicitly with `--workspace <id-or-slug>`.

```sh
corely finance inbox list --workspace synthetic-purchasing --source vendor-bill --action record-payment --from-date 2026-03-01 --to-date 2026-03-31 --json
corely finance inbox get vendor-bill:synthetic-01 --workspace synthetic-purchasing --json
```

List responses report source availability, partial failure, amount and scale, and an opaque continuation cursor. Keep the workspace and filters when using `--cursor`. Exact lookup applies the source and record ID in the owning scoped query. Returned summaries include the owner revision and current next action. Receipt originals and other private evidence remain in their owning Backoffice flows.

Finance inbox summaries use `GET /sso/cli/finance-inbox`, mapped to the authorized workspace API. Release the compatible API and narrow ingress before distributing the upgraded package. Older clients keep using their existing routes. A finance command on an older server reports its unsupported interface.
