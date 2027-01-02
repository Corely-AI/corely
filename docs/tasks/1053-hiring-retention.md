# 1053 Confirm People handoff and erase candidate data on schedule

## Tracking and outcome

[Issue #1053](https://github.com/Corely-AI/corely/issues/1053) in [Hiring #1050](https://github.com/Corely-AI/corely/issues/1050) · [PR #1068](https://github.com/Corely-AI/corely/pull/1068)

Branch `1053-hiring-retention` targets `1052-hiring-decisions`. Depends on #1052.

A recruiter with People permissions can confirm a prefilled staff record for a hired candidate. Closing an application schedules erasure. Manual deletion works earlier. A retry can finish file cleanup without recreating personal data.

## Reuse and plan

The existing People command accepts a transaction, so the profile and reference commit together. The Privacy eraser requires a user identity, which a candidate does not have. Hiring erases its own records, using delayed API outbox work and the private Documents port. Retiring applications never deletes People profiles. See [retention behavior](../products/corely/hiring.md).

## Verification

Set a workspace retention period, hire a candidate and confirm the staff preview. Retry and check there is one staff profile. Erase the candidate and check the profile and audit remain. Exercise the delayed job with the integration test.

`node node_modules/vitest/vitest.mjs run --workspace ./vitest.workspace.int.ts services/api/src/modules/hiring` passed all 12 integration cases on Docker PostgreSQL. Four cover retention, including replayed People handoff, earlier deletion, duplicate jobs, orphan upload cleanup and retry after interrupted file removal. `pnpm --dir packages/web-features exec vitest run src/modules/hiring` passed 12 tests. `pnpm --dir apps/e2e exec playwright test --config playwright.hiring.config.ts` against Docker Backoffice with HIRING_WEB_PORT set passed all 9 Chromium scenarios. Docker API health returned 200 and anonymous Hiring routes returned 401.

## UI/UX evidence

English recruiter at `/hiring` and opening detail. At 1280×900 the staff preview was editable, deletion required confirmation and the reference remained with People. The 390×844 retention settings dialog fit the phone and updated future closures. Browser data is synthetic and route-mocked.

[handoff](./1053-hiring/handoff.png)
[staff-reference](./1053-hiring/staff-reference.png)
[phone-retention](./1053-hiring/phone-retention.png)
[erase-confirmation](./1053-hiring/erase-confirmation.png)
[erased](./1053-hiring/erased.png)

## Impact and remaining work

The 30-day default is configurable and has no legal endorsement. Enable and monitor the existing outbox processor and private storage cleanup. Specialist review is required before any pilot.

No new tables. No deployment, pilot or customer validation.
