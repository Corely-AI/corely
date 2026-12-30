# Scheduled support CLI

These commands use a workspace-scoped [scheduled support grant](corely-cli.md#scheduled-support-agents).
Enable customer Helpdesk and **Reply proposals** in the workspace, then authorize
the three support operations needed by the runner. The delegator needs the
customer queue management permission. The API rechecks that permission and
workspace settings at credential issuance and command execution.

Use the same run UUID and grant for each command in one scheduled run.

```sh
corely operations run support.tickets.list --scheduled --tenant <tenant> \
  --workspace <workspace> --agent <agent> --run-id <run-uuid> --data @page.json --json
```

Send `{"limit":20}` for the first page. For subsequent pages include the previous
`nextCursor` as `cursor`. Items contain `ticketId`, `ticketVersion` and
`reason` (`NEW`, `REOPENED` or `RETURNED`). A short or empty page can still
have a cursor because the API scans eligible candidates in stable ticket ID
order. Continue until `nextCursor` is null. Keep the affected ticket IDs for
partial retries and restart from the first page on the next scheduled run.
This revisits work that arrived before the cursor or became eligible during
the previous pass.

`support.tickets.read` takes `{"ticketId":"<ticket-id>"}`. It returns the current
ticket version, up to eight recent redacted inbound and delivered outbound
messages, and any current reviewer instructions. `locale` is the canonical
language tag when available and `und` when unknown. Treat it as a hint and
use the message language. `truncated` signals omitted history or clipped text.
Do not treat the conversation as complete when this field is true. Attachments,
contact addresses, internal notes, provider references, and raw review evidence
stay in Helpdesk. Messages that mention vouchers or credentials are withheld
from the runner so a reviewer can provide safe context.

`support.reply.propose` takes a conversation version and a new UUID for one
logical submission. For example:

```json
{
  "ticketId": "<ticket-id>",
  "ticketVersion": 4,
  "idempotencyKey": "018e8010-fd25-7f6d-92bc-5ce36dd5ccd6",
  "outcome": "DRAFT",
  "language": "en",
  "body": "You can find your upcoming bookings on the Schedule page.",
  "evidence": {
    "summary": "Verified the Schedule route in the synthetic product.",
    "confidence": "MEDIUM",
    "missingFacts": ["The deployed revision was unavailable."],
    "sourceRevision": "0123abc",
    "investigatedAt": "2026-12-30T12:00:00.000Z",
    "sources": [{ "path": "docs/example.md", "line": 12 }]
  }
}
```

Use outcome `NEEDS_INVESTIGATION` and a brief `reason` instead of `body` and
`language` if evidence is insufficient. The API returns `revision`,
`ticketVersion`, `state` and `updatedAt`. The JSON proposal request is limited
to 128 KiB, and field limits also apply. The private evidence is available to
authorized human reviewers.

For interrupted submissions, retry with the exact input and idempotency key.
The CLI obtains a fresh execution credential and Corely returns the recorded
result if the earlier submission committed. On `CONFLICT`, refresh the
conversation or return it to manual handling if it is no longer available.
Treat `ACCESS_DENIED` and `AGENT_ACCESS_REQUIRED` as stops for that grant.
Report failure classes without logging conversation text, credentials, or
private evidence. To pause the workspace operations, disable **Reply proposals**.
Manual Helpdesk work and other CLI commands remain available.
