# #993 Scoped customer support CLI

## Tracking and scope

- Branch `993-scoped-support-cli` starts at the tested #991 review checkpoint
  `ad6ddd17940a8b8c68c6b9ecad12e8ca8a076ac5`. It includes the merged #992
  scheduled grant prerequisite. [#993](https://github.com/Corely-AI/corely/issues/993)
- Identity exchanges one-use credentials and Issues authorizes the three
  support capabilities. The commands page through current work, project a
  redacted conversation and submit an idempotent proposal for human review.
- The final target is `development` after #991 integrates. Pilot activation
  follows the separate release process.

## Design and verification

Read and list work from tenant- and workspace-scoped records. The stable cursor
advances over scanned IDs, including candidates filtered out in the current
view. The next daily scan restarts from the first page. The proposal guard runs
under the ticket lock after the existing submission receipt lookup, preserving
idempotent recovery from a lost CLI response.

The local scoped CLI integration exercises a real prepared agent against the
scheduled SSO routes and a migrated disposable PostgreSQL instance. The
fixture substitutes a disposable in-memory keyring and uses synthetic owner
permissions and conversations. It verifies eligible pagination, reopened work,
redaction, cross-workspace denial, an unavailable send operation, stale and
idempotent submissions, reviewer return, needs-investigation, feature
disablement and revocation. A proposal exceeding the ordinary 4 KiB SSO limit
passes through the exact proposal path.

The scheduled Identity, normalization and redaction suites passed 8 tests.
The existing Helpdesk ticket and outbound reply suites passed 16 tests.
Both local test databases applied the 42 existing migrations. This ticket
uses the existing JSON receipt and review storage.

- `pnpm --filter @corely/api typecheck`, `pnpm --filter corely-cli typecheck`,
  the CLI build and three agent command tests passed. Targeted ESLint,
  Prettier, architecture checks, and Git whitespace checks passed.
- The Docker API build at `505a8a64d` passed. The full API returned `200`
  from local health. A 6.1 KB proposal reached credential rejection
  (`401`), a read of the same size remained subject to the 4 KiB parser
  (`400`), and a 132 KB proposal hit its upper bound (`400`). Each request
  returned `Cache-Control: no-store`. The requests used only synthetic
  credentials and the disposable database.

The replay onto the #991 CC candidate `7a21367d2` passed 12 scheduled-agent,
normalization and redaction cases, 26 Helpdesk and email-reply regressions,
and 3 CLI agent tests. The scheduled endpoint rejected a proposal containing
CC. Reading a prior delivered reply revealed its redacted message fields
while withholding the stored CC recipients.

On the later #991 candidate `b803cdc3d`, the scheduled Identity and redaction
suites passed six cases. A receipt that applied after a reply remained eligible
even though it had arrived earlier. The agent still saw messages in their
original timestamp order, and common redemption and claim code contexts were
withheld.

On the review-freshness checkpoint `bc997f560`, 12 scheduled-agent,
normalization and redaction cases, 26 Helpdesk and email-reply regressions,
and 3 CLI agent tests passed. A private note kept the existing proposal out
of the agent queue, and a priority change kept current reviewer return
instructions available. Pending and reopened work were checked in one scan.

On the published #991 head `02d38004`, the same 41 API, Helpdesk and CLI
cases passed. The scheduled grant regression also verified that a reviewer
could return a draft after newer inbound mail and the agent could still read
the current instructions after a subsequent metadata change.

The change is API and CLI only. Synthetic JSON examples and operator diagnostics
are recorded in the [scheduled support CLI reference](../backend/scheduled-support-cli.md).
