# Customer support email setup

In **Settings → Workspace → Email forwarding**, a workspace administrator with Helpdesk enabled
can generate, copy, test, pause and rotate a customer support receiving address. The workspace
keeps its address when paused and resumed. Rotation stops the old address immediately, clears the
status for the previous address and preserves the audit history. Access to the address and its
setup test is restricted to workspace administrators. Share it privately with the mail operator.

The provider setup test confirms the signed callback reached Corely for the current address. A
successful setup test alone does not establish that the normal support address, original sender,
spam copy, ticket intake or Zoho delivery have passed the pilot acceptance checks. Follow
[#996](https://github.com/Corely-AI/corely/issues/996) for those checks and the authorized release.

## Prepare a limited pilot

1. In the private rollout record, confirm the normal pilot recipient and its variants, the pilot
   workspace, the original-sender behavior and the owner of the existing mail path. Record before
   checks for root `corely.one` MX, SPF, DKIM and DMARC, normal Zoho inbound and outbound delivery,
   and the finance intake domains. This setup does not authorize live DNS, mail routing or sends.
2. With the release operator's approval, configure **only `inbound.corely.one`** as a Resend
   receiving domain. Publish only the receiving subdomain record values supplied by the provider.
   Keep root `corely.one` MX, SPF, DKIM and DMARC, all existing Zoho mailbox, alias and routing
   configuration, and the expense and invoice domains unchanged. Set up a dedicated
   `email.received` webhook at `POST /support-email/resend` on the approved API and bind
   `SUPPORT_EMAIL_RESEND_WEBHOOK_SECRET` from its secret store. Keep the provider's raw signature
   headers and body on the request. No sending credentials are needed for address setup.
3. Keep production mail copying off until the ticket intake build and its safety controls are ready.
   In the approved pilot workspace, enable receiving and copy the address. Have the operator of the
   authorized mail path add a copy for **only** the exact pilot recipient. Normal delivery must
   continue independently. Use a copy mechanism that preserves the original sender and routes the
   envelope to the generated address. Confirm the trusted provider event exposes that destination
   to Corely. Never infer it from the subject, From address, customer text or a tenant header.
   If the current mail path cannot provide this scoped copy without changing existing Zoho settings,
   stop and resolve the topology as part of the private rollout. Personal inbox auto-forwarding,
   a personal Gmail read grant, and organization-wide routing or spam bypass are out of scope.
4. Choose **Start setup test** and use the exact test subject in a controlled synthetic message
   through the approved pilot route. Check the original delivery and then **Refresh test result**.
   A signed event for the current receiving address and unexpired subject records the result without
   creating a ticket. Late, replayed and rotated-address probes do not advance the result. If it
   expires, start a new test after checking the mail path and the provider delivery log privately.
5. In the pilot acceptance test, send controlled synthetic clean and spam-classified copies and
   compare both destinations. Verify the original sender survives copying and suspicious mail
   received by Corely remains available in restricted review. Keep spam filtering enabled. Record
   upstream rejects and missing copies as limits or failures. Verify that unrelated recipients and
   the existing finance domains still behave as before.

## Roll back

Pause the pilot workspace address and disable only the newly added pilot copy. Verify the normal
destination still receives controlled mail. Follow the authorized release rollback to turn off the
new webhook and remove only its newly added receiving records if necessary. Leave the root domain,
all existing Zoho settings, the finance intake domains, and stored support data and audit history
in place. Compare before and after results before resuming the pilot.

[Resend inbound setup](https://resend.com/blog/inbound-emails) ·
[Resend webhook setup](https://resend.com/features/webhooks)
