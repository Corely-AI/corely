# #847 Deal card outreach

[Issue #847](https://github.com/Corely-AI/corely/issues/847) is part of [#838](https://github.com/Corely-AI/corely/issues/838). Branch `847-deal-card-outreach` targets `development` and uses the reviewed outreach flow from [#835](https://github.com/Corely-AI/corely/pull/836).

On an eligible open card, Email opens the reviewed mailbox composer. A deal with one linked person and no company can prefill that person's address. When the deal has a company or lacks a direct recipient, the rep selects an authorized contact explicitly. Log call and Schedule activity use the existing activity dialog and keep the selected deal ID through retries. Closing a dialog restores the card action's focus without moving the board.

The existing backend checks record access, recipient and sender policies at review and submission. No provider, background send or telephony integration is introduced.
