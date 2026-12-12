# 702. Show one coaching record per client in CRM

- [Issue #702](https://github.com/Corely-AI/corely/issues/702), blocked by [#701](https://github.com/Corely-AI/corely/issues/701).
- Branch `702-coaching-client-record`. Implementation started from `origin/development` at `e2bb40348`.
- The existing CRM contact gains a Coaching section for the assigned coach. The API scopes both the appointment and engagement to the authenticated workspace and filters the engagement by the coach and client Party. The read model omits notes, questionnaires, document grants and checkout credentials.
- Legacy coaching records retain their existing fields. Canonical Booking and request links are available when the upstream paid-coaching workflow records them.

## Verification

Four targeted tests passed for coach and workspace scope, missing records, and canonical Booking status, booking ID, and signature deadline. Chromium rendered the [assigned coach's history](assets/702-coaching-client-record/702-crm-coaching-history.png) at 1440 × 900 and the [empty state](assets/702-coaching-client-record/702-crm-coaching-empty-mobile.png) at 390 × 844 using fixture API responses. The history capture shows the stacked coaching interface, which also includes the #704 completion action.
