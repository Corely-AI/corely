# 12 · Send saved CRM email drafts

## Tracking and outcome

- Issue — [Corely project work item](https://github.com/Corely-AI/corely-marketing/issues/12)
- Branch — `12-crm-draft-send` from `development` at `10ec44320`
- Send and review the existing draft from the lead/contact timeline or CLI. Block the send with a clear explanation if email permission is missing or off. Update the original CRM activity after acceptance.
- Scope — Existing CRM mailbox delivery and saved draft records. No schema changes or deployment.

## Reuse and plan

Review preserves the stored draft's subject, body and recipients. The CRM activity lock reserves the draft for one receipt across senders and mailboxes and saves the address if it came from the contact or lead. Recipient permission and suppression are checked again before delivery. Once a provider accepts the email, the draft endpoints return delivery status. Recovery records the original recipient and updates the same activity. Sent message content is available through the mailbox read path.

## Verification

- `pnpm --filter corely-cli exec tsx --test src/crm-commands.test.ts` exercises explicit confirmation, routing, and CLI error handling.
- The saved-draft PostgreSQL integration test uses the real API with a fake sender. It exercises missing and revoked permission, stale reviews, cross-mailbox retry, and recovery after storage failure, a contact email change, and the loss of mailbox read access.

## UI/UX evidence

Lead and contact timelines show the review action for outbound email drafts. The review lists the actual sending mailbox and the saved message details. The local browser fixture used the production dialog components with synthetic contacts and a stub mailbox API.

- [Desktop review and approval](12-assets/crm-draft-review-desktop.png), 1280 × 900. Opened the dialog with the keyboard, verified the displayed sender and recipient, and approved the simulated send.
- [Phone permission error](12-assets/crm-draft-permission-phone.png), 390 × 844. Confirmed the warning and absence of an approval action, then verified Escape restores focus to **Send draft**.
- [Finish recording](12-assets/crm-draft-finish-recording.png), 1280 × 900. Verified that the dialog shows delivery status and can finish recording without displaying the sent message. Checked the German loading announcement and reduced motion at 390 × 844.

## Impact and remaining work

The legacy communication queue command keeps its existing behavior. The new mailbox draft commands handle review and delivery. Saved attachments are rejected explicitly because the CRM mailbox sender currently accepts text and HTML only.
