# 1051 Restrict openings and candidate documents to authorized Hiring users

## Tracking and outcome

[Issue #1051](https://github.com/Corely-AI/corely/issues/1051) in [Hiring #1050](https://github.com/Corely-AI/corely/issues/1050) · [PR #1066](https://github.com/Corely-AI/corely/pull/1066)

Branch `1051-hiring-register` targets `development`. Started from development at `af8143232`.

An opt-in Hiring register lets recruiters manage openings, add unique contacts and attach private PDFs. Assigned managers can read only their own openings. Public intake is excluded.

## Reuse and plan

The [bounded implementation decision](../products/corely/hiring.md) precedes the first record. Hiring uses extension storage, current workspace membership, tenant app enablement and existing identity, audit and outbox services. Generic document links would expose CVs beyond the opening, so Documents stores the bytes privately without searchable records. No Forms intake or CRM, staff, search or AI projection.

## Verification

As a recruiter create an opening and add a candidate. Retry with the same email, then sign in as the assigned manager and an unrelated member. Expect a conflict, read-only access and denial respectively.

Docker PostgreSQL with `pnpm prisma:migrate` and `node node_modules/vitest/vitest.mjs run --workspace ./vitest.workspace.int.ts services/api/src/modules/hiring` passed all 3 integration cases. Six Hiring component checks passed. Thirteen Documents checks passed, including a Docker GCS emulator. Docker API health returned 200 and anonymous Hiring endpoints returned 401. Architecture checks passed. `pnpm --dir apps/e2e exec playwright test --config playwright.hiring.config.ts` against Docker Backoffice with HIRING_WEB_PORT set passed all 4 Chromium scenarios. The PDF test initially matched two controls. The corrected locator passed on rerun.

## UI/UX evidence

On `/hiring` and opening detail the English recruiter could register a candidate and retrieve a PDF. The assigned manager had a read-only German view at 390×844. Desktop at 1280×900 covered the Vietnamese list, reduced-motion loading, empty, retry and denial. Chromium used synthetic route fixtures. The API tests exercise authorization independently.

[candidate](./1051-hiring/candidate.png)
[phone-manager](./1051-hiring/phone-manager.png)
[openings-vi](./1051-hiring/openings-vi.png)
[loading](./1051-hiring/loading.png)
[denied](./1051-hiring/denied.png)
[error](./1051-hiring/error.png)
[empty](./1051-hiring/empty.png)
[Failed background refresh](./1051-hiring/refetch.png)

During review, a 1280×900 Chromium run against the combined Docker preview
kept an edited title through a simulated server failure and a successful retry.
A subsequent denial hid the editor. The ten register component tests passed.
The combined 15-case API run also verified that late PDF writes retain a
recovery marker when storage times out.

## Impact and remaining work

Document access requires a private GCS bucket. Keep the feature disabled until retention, demand validation and specialist review.

No new tables. No deployment, pilot or customer validation.
