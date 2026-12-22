# Lead reply assist

## Promotion decision

On 22 December 2026 the maintainer explicitly approved bounded implementation of [#843](https://github.com/Corely-AI/corely/issues/843) from `development`. This is a limited implementation exception while customer benefit is unvalidated. Keep the lead reply assist entry point off by default. Any enablement decision follows separate validation of the benefit.

The approved scope is an on-demand preview of a confirmed human reply linked to one lead, followed by an optional editable draft in the existing mail review workflow. Keep ordinary follow-up available. Exclusions include automatic sending, qualification or conversion, background summarization, new providers, and additional copies of mailbox data.

Branch `843-lead-reply-assist` targets `development`. Depends on [#839](https://github.com/Corely-AI/corely/issues/839) and reuses the mailbox controls from [#835](https://github.com/Corely-AI/corely/issues/835).

## How it works

When the preview is enabled, open **CRM → Leads → Board** and select **Review reply** on an eligible card. Choose **Generate preview** to summarize the available text from the lead's latest confirmed reply. The preview shows the source, sender, reply date, expiration and model confidence. If a draft is available and the mailbox allows sending, choose **Edit reply draft** and use the standard email review to approve it.

The preview and approval bind the draft to the current workspace, rep, lead, source reply and mailbox policy. A preview expires after five minutes. The source opens directly in the preview from an authorized mailbox. Mailbox access, recipient and source are checked again before delivery. Lead reply drafts use dedicated review and send routes so an older API cannot drop the proof. If the preview becomes stale after an approved attempt, the original receipt remains available for authorized status checks and recording a delivery the provider already accepted. The ordinary card actions remain available when the preview cannot be used.

## Configuration

`CRM_LEAD_REPLY_ASSIST_ENABLED` defaults to `false`. A separately authorized opt-in also requires `CRM_AI_ENABLED` and enabled workspace CRM AI. Turning the lead reply flag back off removes the action and rejects existing preview proofs. No database migration or mailbox copy is required.

## UI evidence

- [Desktop reply preview at 1440 × 900](./843-assets/lead-reply-desktop.png)
- [Phone reply preview at 390 × 844](./843-assets/lead-reply-phone.png)
- [Phone email approval at 390 × 844](./843-assets/lead-reply-approval-phone.png)
- [Phone delivery recovery with stale preview at 390 × 844](./843-assets/lead-reply-recovery-phone.png)
