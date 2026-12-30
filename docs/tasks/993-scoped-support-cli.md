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

The change is API and CLI only. Synthetic JSON examples and operator diagnostics
are recorded in the [scheduled support CLI reference](../backend/scheduled-support-cli.md).
