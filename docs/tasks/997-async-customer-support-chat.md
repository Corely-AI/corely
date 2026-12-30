# Asynchronous website support chat

Workspace administrators can turn on **Website chat** in Customer Support settings after enabling the Helpdesk app and its customer queue. Select the website that should send requests to this workspace. Chat starts off. It appears on published pages when the domain or platform path resolves to that public workspace and to the selected site. The website runtime can render a tenant's default site under another published workspace URL, but it does not offer chat there without an explicit workspace setting. Preview pages do not load the widget.

Visitors can ask a question without an account and return to check for a reply in the same browser and site. The browser holds a site-scoped HttpOnly cookie for seven days. Clearing it or switching browsers loses access to the anonymous thread. Anonymous threads remain separate from signed-in customer threads. An unanswered message stays in Helpdesk for manual review if the daily investigator is unavailable. The composer accepts plain text and one optional PNG or JPEG up to 192 KiB per message.

A configured reviewer can send a manual reply or approve the exact text of an investigation proposal in the Helpdesk ticket. Helpdesk checks the ticket version and latest accepted customer message again at confirmation. Website replies appear only in the originating thread. The response clock starts when the first customer message becomes visible, and stops on the first confirmed reply. Turning off Website chat pauses new messages while allowing visitors with a valid session to read their existing conversations.

## Private messages and screenshots

The server resolves the published site and workspace and validates the browser session before accessing a thread. Conversation and message lookups include the owner and channel. The widget shows only the customer's accepted messages and confirmed reviewer replies. Held text and screenshots stay in private workspace-scoped storage until a reviewer releases them. Release registers the screenshot as a private document. Dismissal removes the held payload. A held message has no effect on a current proposal or response deadline until it is released.

Screenshot access requires the same thread ownership and published site checks before the API issues a short-lived URL for a visible attachment. The investigator receives accepted text and excludes image bytes, download links, reviewer discussions, and email routing data. Per-replica rate limits protect both site resolution and anonymous session issuance. The issuance quota is per resolved site and peer. Returning visitors have a separate per-session read and write budget. With a shared reverse proxy, new visitors on one site can share the issuance quota. Deployments can apply a customer-IP rate limit at their trusted edge. The public route also enforces a 300 KiB uncompressed request limit.

## Installation and verification

Apply the `20261230173500_customer_support_async_channels` migration before enabling chat. It extends the existing Issues customer-channel constraint and keeps email required for existing manual and email intake. Deploy the compatible API and website runtime before switching on the workspace setting. Before rolling back an API that lacks website and mobile channel support, pause chat and retain a compatible reader for stored tickets.

Use the isolated Helpdesk database for `support-tickets.int.test.ts`. It covers tenant, channel, and visitor boundaries, duplicate sends, paging, moderation, attachment access, response clocks, investigation redaction, and versioned confirmation.

For browser verification, set `SUPPORT_WEBSITE_CHAT_E2E=1`, point `API_URL` and `HELPDESK_E2E_WEB_ORIGIN` to the isolated API and website runtime on loopback, and point `DATABASE_URL` to the loopback `helpdesk_test_997` database. Set `SUPPORT_WEBSITE_CHAT_BACKOFFICE_ORIGIN` to the isolated Backoffice origin to exercise the review dialog. Run `pnpm --dir apps/e2e exec playwright test --config playwright.helpdesk.config.ts website-support-chat.e2e.spec.ts`. The fixture creates a synthetic site, reviewer and two separate visitor sessions. It checks keyboard entry, visible message submission, replay, visitor isolation, a confirmed reply, browser return and retry after intake resumes.

The [Backoffice website selector](./997-assets/website-selection.jpg) shows how a workspace administrator binds chat to a site. The browser suite verifies that a sibling workspace sharing the tenant's published site does not acquire chat and that the API rejects a request over 300 KiB.

| State                             | Desktop, 1440 × 900                                    | Phone, 390 × 844                                   |
| --------------------------------- | ------------------------------------------------------ | -------------------------------------------------- |
| Reviewer confirmation             | [Desktop dialog](./997-assets/review-desktop.jpg)      | [Phone dialog](./997-assets/review-phone.jpg)      |
| Returning conversation            | [Desktop thread](./997-assets/chat-return-desktop.jpg) | [Phone thread](./997-assets/chat-return-phone.jpg) |
| Paused intake with a queued draft | [Desktop retry](./997-assets/chat-paused-desktop.jpg)  | [Phone retry](./997-assets/chat-paused-phone.jpg)  |
