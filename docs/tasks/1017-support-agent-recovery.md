# #1017 Support agent recovery

[Issue #1017](https://github.com/Corely-AI/corely/issues/1017) follows the review of #986. The branch targets development and changes the existing CLI context projection, daily investigator and digest worker.

- Evaluate credential context across the subject and body before returning either field to the investigator.
- Count definitive proposal validation rejection and advance to the next ticket. Preserve exact pending payloads and idempotency keys when the response is uncertain. Existing checkpoints can resume with the new counter.
- Suppress digests while the tenant Helpdesk app is disabled, and keep the next scheduled digest when the workspace has notifications enabled.

## Verification

The offline Docker runner drill exercises an older checkpoint, a definitive rejection followed by later work, and recovery after an ambiguous response. All 27 disposable PostgreSQL tests passed. They exercise the scheduled CLI projection and a digest due while the tenant app is disabled. Six focused unit tests and the architecture check also passed. The changes affect the CLI and worker. There is no interface change.
