# 609. Bring OpenBuk staff workflows into the Corely Booking app

## Tracking and outcome

- [Issue #609](https://github.com/Corely-AI/corely/issues/609), related to [the operational shell in #303](https://github.com/Corely-AI/corely/issues/303)
- Branch `609-openbuk-corely-booking`, based on `development` at `751cf4cdf` · [Draft PR #610](https://github.com/Corely-AI/corely/pull/610)
- The Booking card routes published studios to Schedule for authorized managers. Standard Booking opens Appointments, with a Studio settings entry for eligible admins.

## Reuse and plan

The app directory still launches the existing Booking app. The launch route and sidebar use the active workspace, the operational package and the existing studio lookup. The private routes share Corely's workspace shell and controls. Studio, agenda and review requests call the existing Booking APIs. The People and Tasks entries use the existing apps, and staff bookmarks continue to open the corresponding workflows.

## Verification

- 94 focused Vitest tests passed for the directory, workspace routing, navigation and OpenBuk staff deep links.
- Playwright passed the Booking launch for both workspace types, workspace switching, appointment actions, private draft and publication, team services, anonymous booking, recurring checklists, Daily Work and staff self-service. The Docker runs used an isolated `openbuk_test_609` database with outbound delivery disabled and the production OpenBuk route rewrites mirrored locally. Seven scenarios passed across targeted runs. Daily Work and staff self-service used a 15-second assertion timeout for the local Vite runs. The credentialed background-runner scenario was outside these checks.
- Scoped ESLint passes. Web typecheck reports two existing `knowledge.procedures` capability errors in the unchanged operational request form. The locale check reports existing shared-catalog gaps.

## Review follow-up

Booking opens Appointments immediately in workspaces with public booking disabled and falls back automatically when Studio discovery fails. A successful draft or publication in another workspace shows a confirmation for the original workspace. Reopening its Studio waits for any pending setup write before reading. The targeted Vitest run passed 109 tests, including the review regressions and coverage for first-time setup, publication, and session changes.

## UI/UX evidence

Synthetic Booking manager captures from the Docker-backed run.

- [Schedule in dark mode at 1280 × 720](609-assets/schedule-desktop-dark.png)
- [Schedule in light mode at 390 × 844](609-assets/schedule-mobile-light.png)
- [Studio settings in dark mode at 1440 × 1000](609-assets/studio-settings-desktop-dark.png)

## Impact

The change is in the staff frontend. Existing workspace selection, save and publish actions, and the Booking API remain the basis for access and appointment changes.
