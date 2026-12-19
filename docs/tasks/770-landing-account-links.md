# 770 Landing account links

## Tracking and outcome

[Issue 770](https://github.com/Corely-AI/corely/issues/770) · OPS-24 under OPS-22,
dependent on OPS-23. Local branch `770-landing-account-links` starts at
`main` (`55349a661`). Local handoff only. No PR or deployment.

## Reuse and scope

The static homepage and its existing language switcher, team tabs and Booking
preview share the app root with `src` and `lang`. The Booking dialog is the
existing offer mapped to `coach`. Window events distinguish `signup_click`
and `signin_click` with `detail.src`. The opt-in aggregate counter stays
source-free. Do not infer completed signups by source. Preserving parameters
through app redirects and changes to authentication remain outside this patch.

Hold capability claims for verification, including booking, invoices, CRM
connections, documents, AI, hosting location, DPA, payments, e-signatures,
questionnaires, session notes, Czech, custom domains and agency mode.
The homepage keeps examples illustrative; no verification notice is shown.

## Verification and UI evidence

- `node --experimental-strip-types --test apps/landing/scripts/account-links.test.mjs`
  passed all six source cases. `git diff --check` passed for tracked edits.
- `pnpm --filter @corely/landing lint` and `pnpm --filter @corely/landing typecheck`
  could not start. Corepack cache access was denied and dependencies are absent.
- Browser testing and screenshots are pending for the same reason. Serve the
  local landing build on 127.0.0.1 port 4181 with external analytics disabled.
  Run `pnpm --filter @corely/e2e exec playwright test --config playwright.landing.config.ts landing-account-links landing-booking`.
- Inspect English at 1440px and German at 390px. Check both header links with
  the menu closed, 44px targets, focus, wrapping and horizontal overflow.
  Check hero anchors, all three team tabs, the closing contact dialog, footer
  and Booking preview. Confirm no account events on load and one matching event
  per click or Enter activation. Keep external navigation intercepted.

## Remaining work

The sandbox denied the linked worktree index lock. The DCO commit is pending.
Keep the change local for independent QA.
