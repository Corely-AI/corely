# #995 Daily support investigation

## Tracking and outcome

- [#995](https://github.com/Corely-AI/corely/issues/995) belongs to [#986](https://github.com/Corely-AI/corely/issues/986) and depends on [#993](https://github.com/Corely-AI/corely/issues/993).
- Branch `995-daily-support-investigator` uses the tested #993 checkpoint
  `ce576bb4f30032e447a233326976c6c59d67a910`. Target the #993 branch until
  its CLI operations are integrated into `development`.
- The [operating guide](../backend/scheduled-support-investigation.md)
  documents the external runner, its isolation boundary and the offline drill.

## Implementation

The coordinator calls the existing scheduled CLI over stdin JSON, keeping the
same workspace and run identity across capabilities, list, read and proposal.
It atomically checkpoints incomplete pages and proposals with their exact
idempotency keys. Resume reuses the saved revision and payload. The pinned
Git export includes approved tracked files only. The investigator accepts a
bounded conversation projection, accesses the read-only export and returns
a draft or investigation request. Evidence contains checked source paths and
lines, freshness, confidence and missing facts. Logs contain only counts
and failure categories.

## Verification

| Check                                                                    | Result and boundary                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node --test scripts/scheduled-support/runner.test.mjs`                  | The offline coordinator, isolated synthetic CLI contract and Docker investigator passed together. The drill covers a Vietnamese draft with pinned source, test and guide references, a vague voucher issue, misleading input, stale work after a customer reply, an accepted submission with a lost response, overlap, skipped days, revoked access, an inaccessible checkout and no credential environment in the investigator. |
| Node syntax, ESLint, Prettier, architecture and staged whitespace checks | Passed. Formatting and lint used installed tools from the sibling worktree with the identical ESLint config.                                                                                                                                                                                                                                                                                                                     |

The synthetic drill ran against a temporary Git repository on Node.js 22.21.1
and a local Linux Docker engine. Its CLI fixture exercises the exact command
line and models responses from the #993 contract. The production OS keyring,
Corely workspace and external product repository belong to the separately
authorized pilot verification in [#996](https://github.com/Corely-AI/corely/issues/996).

Reapplying onto the refreshed #993 candidate preserved the scheduled CLI command
arguments, list and conversation projections, and proposal input and response.
The human reviewer’s CC override stays outside the scheduled conversation and
proposal schemas.
The final candidate selects the recent conversation window by application order
before displaying it by message timestamp. Its internal selection data stays
outside the CLI projection used by the runner.

## UI/UX evidence

No Backoffice or customer interface changes. Verification uses the executable
command and asserts sanitized process results.

## Impact and recovery

There are no API, schema or deployment changes. Host scheduling, source access
and the approved investigator image stay under the product team’s control.
Pause the schedule and revoke its grant when ending access. Keep the private
checkpoint while reconciling an uncertain submission. Manual Helpdesk remains
available.
