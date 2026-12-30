# #1016 Support Knowledge draft privacy

[Issue #1016](https://github.com/Corely-AI/corely/issues/1016) follows
[#999](https://github.com/Corely-AI/corely/issues/999) under
[#986](https://github.com/Corely-AI/corely/issues/986).
The branch `1016-support-knowledge-privacy` targets `development`.

The original edit command rejected structured secrets and links. The customer-name check only
ran at publication. Knowledge managers could therefore read personal details saved in drafts
even without Helpdesk reviewer access.

Knowledge now checks Helpdesk reviewer authority before showing or changing linked drafts.
Helpdesk reuses the publication privacy check during edits to reject known customer contact
details and ticket references. Legacy drafts stay available for authorized correction.
Published snapshots remain readable through standard workspace Knowledge permissions.

The change uses the existing provenance records and does not require a migration. There is
no change to native app integration, mail delivery, or suggestion activation.

## Verification

The Helpdesk and Knowledge integration suites passed 26 tests against two isolated PostgreSQL 16
databases in Docker. Both started empty and received all 43 checked-in migrations. The regression
checks rejected contact details in both title and body, kept a legacy draft out of Knowledge-only
list and detail responses, denied edits and archival without reviewer authority, and allowed the
designated reviewer to correct and publish the article.

```sh
pnpm exec vitest run --workspace vitest.workspace.int.ts --maxWorkers=1 --minWorkers=1 \
  --testTimeout=30000 support-tickets.int.test.ts procedures.int.test.ts
```

Set `HELPDESK_TEST_DATABASE_URL` and `KNOWLEDGE_TEST_DATABASE_URL` to the corresponding disposable
loopback databases before the run. The browser test uses the same Helpdesk database with the local
test API and Backoffice. Its approved local endpoints are recorded in the test.

The Docker API typecheck and bundle passed, and the isolated API returned HTTP 200 on health.
The architecture check passed. The existing Backoffice bundle was used because the frontend
source is unchanged. The Chrome journey passed with 1440 × 980 desktop and 390 × 844 phone
viewports. It checked ordinary Knowledge access after publication, draft access denial,
invalid edit recovery, and prevention of publication after withdrawing a source.

- [Draft access denied for a Knowledge-only manager on desktop](1016-assets/knowledge-draft-denied-desktop.png)
- [Correcting a rejected draft edit on a phone viewport](1016-assets/knowledge-private-edit-recovery-phone.png)
