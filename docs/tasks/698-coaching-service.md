# #698 Configure a paid coaching service

## Tracking and outcome

- Issue [#698](https://github.com/Corely-AI/corely/issues/698).
- Branch `698-coaching-service` targets `development` at `e2bb40348`.
- A Booking manager configures one paid coaching service through Booking in Backoffice. The setup reuses an active staff resource and a published single-signer Corely Sign template.

## Implementation

Booking stores the workspace-scoped policy in extension storage and audits changes transactionally. The policy records the selected Sign revision, consent text, signature deadline, refund rule and automation approval. Booking and Sign validate authoritative records before saving. Setup applies to a private, inactive Booking service so the standard public route cannot confirm a slot before payment and signing. The manager who first configures the service is its coach account. The selected resource supplies its availability.

The paid checkout, Sign deliveries and booking confirmation are covered by [#699](https://github.com/Corely-AI/corely/issues/699), [#700](https://github.com/Corely-AI/corely/issues/700) and [#701](https://github.com/Corely-AI/corely/issues/701).

## Verification

| Check                                       | Result and limits                                                              |
| ------------------------------------------- | ------------------------------------------------------------------------------ |
| `pnpm --filter @corely/contracts typecheck` | Passed.                                                                        |
| `pnpm prisma:generate`                      | Passed with a local placeholder database URL. No database connection was used. |
| Commit hooks                                | Scoped Prettier and lint-staged passed.                                        |
| API typecheck                               | Blocked by missing workspace build artifacts in the isolated checkout.         |
| Docker validation                           | Pending.                                                                       |

## UI/UX evidence

The existing Booking service editor's configuration component was rendered in a local Vite fixture using synthetic API responses. The manager selected a coach and Sign template, checked the populated revision, supplied consent, approved payment-triggered sending, saved and reloaded. Both views use Chromium and English. End-to-end access, persistence and delivery with a running API and Sign remain pending.

- [Desktop at 1280 × 900](698-assets/coaching-service-desktop.png)
- [Phone at 390 × 844](698-assets/coaching-service-mobile.png)

### Review follow-up

The settings now offer published one-recipient revisions, preserve the selected revision after saving, and lock the form while the request is pending. A failed setup request shows an alert, a toast and a retry action. The consent error identifies the textarea visually and through its accessible description.

Chromium verified the retry, revision selection, whitespace-only consent, pending-save lock and saved state at 1280 × 900 and 390 × 844. Requests used synthetic local fixture data. The focused Sign and Booking suites passed five checks, and the contracts build passed.

- [Desktop load retry and error toast](698-assets/coaching-review-retry.png)
- [Mobile consent validation](698-assets/coaching-review-consent.png)

### Restore standard booking

In Backoffice, open the service editor and choose **Restore standard booking** in **Paid 1:1 coaching**. Booking waits for pending reservations to be confirmed, cancelled or expire. The manager can pause new coaching checkouts while the pending reservations finish.

The service stays private until a manager activates it in Booking. The switch preserves the service and its history. Existing invoices, payment records, receipts and agreements stay linked. The checkout and payment handlers share the restoration lock for starting and extending provisional holds. A late capture after expiration continues through the existing release and refund workflow.

Chromium verified cancelling the switch, the pending-reservation message, and a successful retry on desktop and phone with synthetic API responses. The Booking integration test used disposable PostgreSQL to verify live checkout and signing holds, scope, expired holds and service retention.

- [Desktop confirmation](698-assets/coaching-restore-confirmation.png)
- [Mobile pending-reservations message](698-assets/coaching-restore-pending.png)
