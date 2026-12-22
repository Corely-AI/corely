# #847 Deal card outreach

[Issue #847](https://github.com/Corely-AI/corely/issues/847) is part of [#838](https://github.com/Corely-AI/corely/issues/838). [PR #861](https://github.com/Corely-AI/corely/pull/861) targets `846-deal-board-filters` from `847-deal-card-outreach` during stacked review. Retarget to `development` after PR #860 lands. The ticket uses the reviewed outreach flow from [#835](https://github.com/Corely-AI/corely/pull/836).

On an eligible open card, Email opens the reviewed mailbox composer. A deal with one linked person and no company can prefill that person's address. When the deal has a company or lacks a direct recipient, the rep selects an authorized contact explicitly. Log call and Schedule activity use the existing activity dialog and keep the selected deal ID through retries. Closing a dialog restores the card action's focus without moving the board.

The existing backend checks record access, recipient and sender policies at review and submission. No provider, background send or telephony integration is introduced.

## Verification

The 44 CRM feature unit tests, web package typecheck and architecture check passed. Signed-in Chromium verified a logged call, a scheduled task, a replayed activity request, same-customer deal isolation, explicit recipient selection for a company, cancellation before mail approval, focus restoration and EN, DE and VI shortcuts. The test simulated mailbox review and asserted zero provider-send requests. The local API and database used Docker with a host Vite frontend.

## UI/UX evidence

- [Saved call on desktop, 1440 × 900](./847-assets/deal-card-call-desktop.png)
- [Scheduled activity on phone, 390 × 844](./847-assets/deal-card-schedule-phone.png)
- [Email review on phone before approval](./847-assets/deal-card-email-review-phone.png)
- [Selected company contact in the approval screen, 390 × 844](./847-assets/deal-card-company-review-phone.png)
- [German board on phone](./847-assets/deal-card-outreach-phone-de.png)
- [Vietnamese board on phone](./847-assets/deal-card-outreach-phone-vi.png)
