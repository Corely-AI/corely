# Corely CLI

Class, student and finance commands require Corely CLI 0.4.0 or later. Run `corely --version` to check.

Use `corely finance --help` for the finance register, document commands, accounting exports, and payment batches.

Sign in to a Corely instance, list your workspaces, work with CRM records and CSV imports, run classes, add expense receipts, prepare payment batches, and manage scoped agent access.

## Install

Requires Node.js 22.19 or newer.

```sh
npm install --global corely-cli
corely --version
```

Set `CORELY_URL` to your Corely instance's HTTPS sign-in origin. For `app.corely.one`:

```sh
export CORELY_URL=https://app.corely.one
```

In PowerShell:

```powershell
$env:CORELY_URL = "https://app.corely.one"
```

Run these commands from an interactive terminal with a browser on the same machine:

```sh
corely auth login
corely workspaces list
corely --help
```

Your instance must have CLI sign-in enabled. See the [Corely CLI guide](https://github.com/Corely-AI/corely/blob/development/docs/backend/corely-cli.md) for server setup, CRM commands, CRM imports, and agent access.

Run `corely crm leads --help` for lead commands and timeline notes. See the
[lead editing walkthrough](https://github.com/Corely-AI/corely/blob/development/docs/backend/corely-cli.md#edit-a-lead-and-add-a-timeline-note)
for a complete example and server requirements.

Run `corely classes --help` for programs, class groups, sessions, students, enrolments,
attendance, milestones and resources. See
[classes](https://github.com/Corely-AI/corely/blob/development/docs/backend/corely-cli.md#classes)
for a program file example, what stays in the web app, and server requirements.

Run `corely expenses receipts upload <file> --workspace <id-or-slug>` to add a PDF, JPEG
or PNG receipt to your receipt inbox. This requires Corely CLI 0.3.0 or later. See
[expense receipts](https://github.com/Corely-AI/corely/blob/development/docs/backend/corely-cli.md#expense-receipts)
for limits and server requirements.

Run `corely finance --help` for payment batch and external payment confirmation commands.
Use the [Finance payment batch guide](https://github.com/Corely-AI/corely/blob/development/docs/backend/corely-cli.md#finance-payment-batches)
for examples, server requirements, and replay behavior.

The [source code](https://github.com/Corely-AI/corely/tree/development/apps/cli) is available in the Corely repository. The CLI is licensed under AGPL-3.0-only. The license text ships in `dist/LICENSE`.

### Finance documents

Use the same workspace and payer decision as the Finance Inbox.

```bash
corely purchasing bills upload ./synthetic-invoice.xml --workspace demo-team --json
corely purchasing bills recover <upload-key> --workspace demo-team --json
corely finance documents preview VENDOR_BILL:<id> --workspace demo-team --json
corely finance documents route RECEIPT_DRAFT:<id> --workspace demo-team --revision <revision> --data @payer.json --yes --json
corely finance documents submit RECEIPT_DRAFT:<id> --workspace demo-team --revision <new-revision> --yes --json
```

Open a fresh preview after routing to obtain the revision for submission. Use `--data -` to read JSON from standard input. `SUPPLIER_UNPAID`, `PERSONAL_PAID` and `COMPANY_PAID` hand the original to an owner draft. `UNKNOWN`, `DISPUTED` and `MIXED` put the original on hold without creating a draft. `CORRECTION_REQUIRED` directs you to the owning app to correct a locked source or draft. Submission starts the owner's existing review workflow.

The CLI accepts supported supplier invoice XML, PDF, PNG and JPEG up to 3 MiB. An upload prints its content-based recovery key on stderr. Use `recover` with that key if the server response is lost. For receipt uploads, repeat the existing command with the same file and `--upload-key`. Finance commands return exit status 0 on success, 2 for usage errors and 1 for other failures. With `--json`, stdout contains one JSON result and retry keys stay on stderr.

### Finance inbox

Use the workspace you want to inspect and the returned source-qualified reference.

```sh
corely finance inbox list --workspace synthetic-purchasing --source vendor-bill --action record-payment --from-date 2026-03-01 --to-date 2026-03-31 --json
corely finance inbox get vendor-bill:synthetic-01 --workspace synthetic-purchasing --json
```

The list returns the source availability, scoped summaries, and an opaque `nextCursor`. Pass that value with the same workspace and filters to continue. A partial response identifies a failed source. An unavailable source is disabled or outside the current role's access. Sometimes a filtered page is empty and still has a continuation.

A detail read returns only the summary visible in the selected workspace's current inbox. References distinguish vendor bills, receipt drafts, expenses and claims. Revisions identify the owner's current record. The summary includes explicit currency, amount scale, next action, and review, payment, and filing states where available. Overdue hints come from the same inbox. The separate `corely expenses receipts list` still shows your personal receipt inbox.

For automation, `--json` emits one JSON value on stdout. Exit code 0 is success, 2 is invalid command usage, and 1 is an authentication, permission, missing record, cursor, or upstream error. A server without CLI finance inbox support returns an unsupported server error. The commands require compatible server and ingress support before an upgraded client can use them.
