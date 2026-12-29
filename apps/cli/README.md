# Corely CLI

Sign in to a Corely instance, list your workspaces, work with CRM records and CSV imports, add expense receipts, and manage scoped agent access.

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

Run `corely expenses receipts upload <file> --workspace <id-or-slug>` to add a PDF, JPEG
or PNG receipt to your receipt inbox. This requires Corely CLI 0.3.0 or later. See
[expense receipts](https://github.com/Corely-AI/corely/blob/development/docs/backend/corely-cli.md#expense-receipts)
for limits and server requirements.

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

Open a fresh preview after routing to obtain the revision for submission. Use `--data -` to read JSON from standard input. The routing command saves a draft or records a hold. Submission starts the owner's existing review workflow.

Purchasing accepts supported invoice XML, PDF, PNG and JPEG up to 10 MiB. An upload prints its content-based recovery key on stderr. Use `recover` with that key if the server response is lost. For receipt uploads, repeat the existing command with the same file and `--upload-key`. Finance commands return exit status 0 on success, 2 for usage errors and 1 for other failures. With `--json`, stdout contains one JSON result and retry keys stay on stderr.
