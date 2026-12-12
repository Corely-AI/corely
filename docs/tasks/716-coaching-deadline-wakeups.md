# #716 Schedule coaching deadlines on demand

Issue [#716](https://github.com/Corely-AI/corely/issues/716) follows [coaching Epic #715](https://github.com/Corely-AI/corely/pull/715). The implementation is on the existing `698-705-paid-coaching-epic` branch against `development`.

Persist coaching deadlines as outbox jobs. Cloud Tasks dispatches them through the existing configured queue and an authenticated drain endpoint. A database-gated local scheduler recovers eligible work including expired leases, while existing shared runners retain their schedule.

The [operator guide](../devops/self-hosted-background.md) covers queue setup, runtime credentials, HTTPS routing, and the private-network fallback.

## Verification

- 64 focused API tests and four PostgreSQL-backed Sign tests passed. Coverage includes checkout replay, the signature-grace cutoff, payment reconciliation, preparation scheduling, debrief delivery, and outbox recovery.
- Six Cloud Tasks and post-commit dispatcher tests passed with a mocked queue. The API typecheck, architecture check, scoped API lint and formatting checks passed.
- The local scheduler used disposable PostgreSQL and a local HTTP fixture. Empty and future work and active leases made zero HTTP requests. Due jobs and expired leases made authenticated drain requests. The drain endpoint also passed an HTTP authentication check using Nest.
- Runtime code reuses the configured Cloud Tasks queue. Cloud delivery was verified with a mocked queue and a local HTTP target. A smoke run against a managed test queue is still pending. Verification involved no browser changes.
