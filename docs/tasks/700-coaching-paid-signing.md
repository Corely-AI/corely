# 700 Paid coaching invoice and Sign invitation

## Tracking and outcome

- [#700](https://github.com/Corely-AI/corely/issues/700) · prerequisite [#699](https://github.com/Corely-AI/corely/issues/699).
- Branch `700-coaching-paid-signing` targets the #699 checkout branch until that change is integrated into `development`.
- A verified capture on the canonical Booking checkout lane starts invoice issuance and a native Sign invitation for the snapshotted recipient, template revision, and deadline. Legacy coaching capture events keep their existing behavior.

## Reuse and plan

The worker consumes the existing capture event and validates the stored checkout, scope, and paid hold. It reuses the Invoices payment workflow and Corely Sign's authorized draft and send commands. A stable Sign request key and a persisted engagement link let retries continue after partial failures. An engagement advisory lock protects invoice creation and linking. Payment recording and email reuse stable keys. The Signing approval actor is captured in the checkout snapshot and checked by Sign when it sends.

## Verification

| Check                                                                                                                                                                                               | Result                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `pnpm prisma:generate`                                                                                                                                                                              | Generated the local Prisma client.                                     |
| `pnpm --dir services/api exec vitest run src/modules/coaching-engagements/application/native-agreements.spec.ts src/modules/sign/__tests__/signing-lifecycle.spec.ts --maxWorkers=1 --minWorkers=1` | 7 passed. Sign command adapters are mocked for the paid routing tests. |

## UI/UX evidence

Existing Backoffice signing screens are reused. The pending booking receipt depends on #699. Rendered checkout-to-Sign verification remains to run against the combined branches and a local test payment provider.

## Impact

Compatibility relies on the checkout snapshot delivered by #699. #701 owns verified completion, hold release and refund. Keep the paid lane unpublished until the combined flow and retry behavior pass local integration checks.
