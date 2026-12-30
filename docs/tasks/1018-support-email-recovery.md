# #1018 Support email recovery

[Issue #1018](https://github.com/Corely-AI/corely/issues/1018) tracks four
findings from the [Corely AI Support epic](https://github.com/Corely-AI/corely/issues/986).
Branch `1018-support-email-recovery` targets `development`.

- A confirmed first request rejection closes the approval as failed. A later
  rejection cannot resolve ambiguity about an earlier attempt with the same key.
- The routing guard rejects the configured sender, Reply-To and receiving
  subdomain as customer destinations, including when a worker rechecks approval.
- A current reviewer can explicitly confirm a new reply when a paused approval
  was never attempted and the original reviewer has lost access. The old
  approval is retired and audited in the same transaction.
- Reply headers target the latest applied customer message. The conversation
  continues to display messages in receipt order.

The change extends the existing reply, receipt and confirmation flow. See the
[operator guide](../backend/support-email-setup.md#human-confirmed-replies).
No database migration or configuration change is required.
