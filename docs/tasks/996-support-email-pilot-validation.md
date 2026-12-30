# #996 Support email pilot validation

- Issue and parent: [#996](https://github.com/Corely-AI/corely/issues/996) under [#986](https://github.com/Corely-AI/corely/issues/986).
- Prerequisites: [#994 founder notifications](https://github.com/Corely-AI/corely/issues/994) and [#995 external agent runbook](https://github.com/Corely-AI/corely/issues/995).
- Branch: `996-support-email-pilot-validation`, initially based on `origin/development` at `d08e056ad47ded752b00a9107b33153579ac2e30`. Before publishing, verify that the comparison base contains the delivered prerequisites and refresh the tests and links.
- PR: pending prerequisite integration or a verified stack base.

The [operator runbook](../devops/support-email-pilot.md) covers the protected root
Zoho Mail baseline, approved receiving subdomain, workspace and pilot delivery,
explicit human review and a rollback drill. The DNS helper captures the root
mail records with operator-supplied existing DKIM selectors and compares two
snapshots independently of record order. It reports changed record labels and
rejects incomplete snapshots. DNS results cover the captured records. Separate
provider routing and delivery observations are required for acceptance.

## Verification

| Check                                                               | Result and limits                                                                                                    |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `node --test scripts/support-email/check-support-mail-dns.test.mjs` | Synthetic coverage for DNS record selection and normalization, drift and incomplete snapshots, and resolver failures |
| Live root DNS snapshots, ordinary Zoho and pilot delivery           | Pending authorized target, controlled addresses, owner evidence and pilot release                                    |
| Pilot mail, reviewer, agent and rollback acceptance                 | Pending the integrated prerequisites, release authorization and pilot sign-off                                       |

This preparation changes no interface. The live pilot still requires synthetic
desktop and phone review evidence for approval, stale draft handling and recovery.
Keep the issue open until the release owner records operational acceptance.
