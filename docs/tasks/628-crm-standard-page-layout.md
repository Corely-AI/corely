# Standard CRM page layout

The centered People and Companies layouts added a large desktop gutter beside the workspace sidebar.
The affected record and form screens now share the Invoice create layout. The workspace inset
stays consistent across loading, error, and loaded states. Create and edit routes place their
existing form controls in the page header and retain native form submission.

This is a follow-up to the CRM UI alignment in [#628](https://github.com/Corely-AI/corely/issues/628).
The branch is `628-crm-standard-page-layout` and targets `development`. The maintained layout
guidance is in [AGENTS.md](../../AGENTS.md) and the [CRUD standard](../frontend/crud-ui-standard.md).

## Rendered evidence

Synthetic records in a disposable Backoffice workspace. Desktop captures use dark mode at
1440 × 900. Phone captures use light mode at 390 × 844. Both use English.

- [Person detail on desktop](628-standard-layout-assets/person-1440.png)
- [Person detail on phone](628-standard-layout-assets/person-390.png)
- [Edit person on phone](628-standard-layout-assets/edit-person-390.png)

The browser check compared People and Companies details, Person edit, Lead, Sequence, Account,
and Import forms with Invoice create. Headers used a 32 px desktop and 16 px phone inset.
The check measured both page edges and confirmed that every header control fit in the viewport.

## Verification

- The production Backoffice build, Web Shared and Web Features typechecks, and changed-file ESLint
  completed. Scoped ESLint reported existing warnings and zero errors.
- Chromium ran against a Backoffice build, API, PostgreSQL, and Redis hosted in isolated Docker
  containers. The People/Companies brand and identity scenarios and Deal/Activity form scenario
  passed. The former now asserts the People detail and create header insets. The latter covers
  light and dark modes, both viewport sizes, and English, German, and Vietnamese.
- Existing Lead, Account, and Sequence create scenarios passed. The Sequence scenario passed on
  its isolated rerun after the list timed out in the parallel run.

- CSV import and export, and standalone Note attachment scenarios passed after the fixture provided
  a private storage emulator and ran the API outbox. The import and export checks covered the
  updated detail screens and the Note check opened the standalone route on desktop and phone.
- A separate browser check verified keyboard Back from a Person and Invoice, Cancel from the
  Person editor, and the recovery action after an injected Person read error.

The focused Invoice create scenario passed. The focused dirty-form and route-guard scenario passed
with a 15-second assertion timeout after development-server cold routes exceeded the default.
The seven CRM identity unit tests passed after the fixture isolated the coaching panel. The
repository-wide pre-push run did not complete successfully because of missing generated API
dependencies and an outbox test timeout. The branch was pushed with the hook's documented
push-only override after the scoped checks passed.
