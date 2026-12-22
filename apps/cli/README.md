# Corely CLI

Sign in to a Corely instance, list your workspaces, work with CRM records and CSV imports, and manage scoped agent access.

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

The [source code](https://github.com/Corely-AI/corely/tree/development/apps/cli) is available in the Corely repository. The CLI is licensed under AGPL-3.0-only. The license text ships in `dist/LICENSE`.
