# #960 CLI finance inbox

- Issue [#960](https://github.com/Corely-AI/corely/issues/960), part of [#944](https://github.com/Corely-AI/corely/issues/944).
- Branch `960-cli-finance-inbox` targets `development` and builds on [issue #945](https://github.com/Corely-AI/corely/issues/945), delivered in [PR #967](https://github.com/Corely-AI/corely/pull/967).
- Uses the existing CLI session, workspace discovery, and shared owner-authorized Finance Inbox response. Exact ID lookup goes through the selected source's scoped query. The summary carries the owner revision. Receipt upload and list remain separately scoped.
- The ingress forwards only the exact Finance Inbox GET collection. No UI flow changes. Package publication is a separate release action.

## Verification

- Built and packed `corely-cli` 0.3.0 locally. The package used its normal OS credential store and workspace selection with two synthetic workspaces and the real Docker API and PostgreSQL.
- Verified exact bill lookup, whole-unit VND, Expenses-only receipt listing, workspace denial, invalid cursor recovery, and the existing receipt list command. [Sanitized terminal transcript](960-assets/packed-transcript.txt).
- Seven inbox service and authenticated HTTP checks, 11 CLI checks, and 13 ingress checks passed. The Docker API returned HTTP 200 on health.
