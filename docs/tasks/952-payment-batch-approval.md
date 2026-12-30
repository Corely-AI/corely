# #952 Payment batch approval and Finance handoff

- Issue [#952](https://github.com/Corely-AI/corely/issues/952), part of [#944](https://github.com/Corely-AI/corely/issues/944).
- Branch `952-payment-batch-approval` targets [#951](https://github.com/Corely-AI/corely/pull/969), with `development` as the final integration base.

## Workspace workflow

1. Open a saved batch and select **Payment approval and handoff**. A workspace manager configures the primary reviewer, alternate, Finance members, optional email recipients, language, template and evidence rule. Sending starts disabled.
2. Request approval against the saved batch version. The preparing and submitting members cannot make the departmental decision. The alternate can act when the primary reviewer is ineligible. A reviewer can return or reject the batch with a reason. The requester can resubmit a returned request or prepare a new version after rejection. The review identity changes with each resubmission. Approval makes the request available to Finance and sends an in-app notification to configured members who have access to every source.
3. An authorized sender previews the recipients, per-currency amounts and access-controlled links. Required original evidence and the current departmental decision are checked again at confirmation and when the delivery worker claims the request. The sender can download the request when mail is unavailable.
4. Review the delivery status on the batch. A definite successful send emits `finance.payment-batch.handoff-delivered`. A provider timeout or expired dispatch claim marks an uncertain result for manual review. Replaying a confirmation or a delivery event cannot send a second message for the same attempt. An audited pre-send failure can be retried after a fresh preview and confirmation.

## Ownership and rollout

The handoff keeps the Purchasing and Expenses approvals separate and uses their existing source access and revision checks. Departmental review uses the Approvals routing policy and versioned decision records, and the handoff stores delivery attempts under its workspace. Documents remain behind their existing authenticated owners. Email contains the selected plain-text summary and controlled links. Request delivery leaves batch and owner payment state unchanged.

When CLI batch reads from [#962](https://github.com/Corely-AI/corely/pull/977) share the same base, the native handoff supplies review status, delivery status and the delivery timestamp through the existing batch access checks.

This workflow uses Corely storage and requires no new migration. Deploy the decision API with the Web client so reviewer actions submit the current review identity. Existing `WEB_BASE_URL` and configured Resend delivery enable the optional send action. A manager can disable sending while preserving historical review and delivery. Keep approved requests and delivery history when rolling back the application.

## Verification

- Three PostgreSQL service cases passed, including disabled email, recipient revision, required originals, exact replay, rejection, uncertain delivery and the restricted status projection. The test mail provider is synthetic.
- The packaged API passed its real HTTP regression against isolated Docker PostgreSQL. It verifies a same-version stale decision conflict, no self-approval, alternate routing, rollback when no Finance member can access every source, rejection of handoff reads for a member who cannot see every source, notification replay, and the original approved version remaining read-only after the batch advances. Email is disabled in this scenario.
- Docker Backoffice Playwright verified [returned](952-assets/returned-desktop.png), [stale review recovery](952-assets/stale-review-desktop.png) and [approval preview](952-assets/preview-desktop.png) on desktop. Phone verification covered [failed delivery](952-assets/failed-phone.png), [delivered](952-assets/delivered-phone.png) and the [pinned historical review](952-assets/historical-review-phone.png) with current actions hidden. The browser uses synthetic HTTP responses.
