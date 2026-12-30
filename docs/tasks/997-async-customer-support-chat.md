# Asynchronous website support chat

Workspace administrators can turn on **Website chat** in Customer Support settings after enabling the Helpdesk app and its customer queue. Chat starts off. It appears on published website pages when their configured domain or platform path resolves to the same public workspace and site. Preview pages do not load the widget.

Visitors can ask a question without an account and return to check for a reply in the same browser and site. The browser holds a site-scoped HttpOnly cookie for seven days. Clearing it or switching browsers loses access to the anonymous thread. Anonymous threads remain separate from signed-in customer threads. An unanswered message stays in Helpdesk for manual review if the daily investigator is unavailable. The composer accepts plain text and one optional PNG or JPEG up to 192 KiB per message.

A configured reviewer can send a manual reply or approve the exact text of an investigation proposal in the Helpdesk ticket. Helpdesk checks the ticket version and latest accepted customer message again at confirmation. Website replies appear only in the originating thread. The response clock starts when the first customer message becomes visible, and stops on the first confirmed reply. Turning off Website chat pauses new messages while allowing visitors with a valid session to read their existing conversations.

## Private messages and screenshots

The server resolves the published site and workspace and validates the browser session before accessing a thread. Conversation and message lookups include the owner and channel. The widget shows only the customer's accepted messages and confirmed reviewer replies. Held text and screenshots stay in private workspace-scoped storage until a reviewer releases them. Release registers the screenshot as a private document. Dismissal removes the held payload. A held message has no effect on a current proposal or response deadline until it is released.

Screenshot access requires the same thread ownership and published site checks before the API issues a short-lived URL for a visible attachment. The investigator receives accepted text and excludes image bytes, download links, reviewer discussions, and email routing data. The open and request rate limits are per API replica and keyed by the origin host and trusted peer address. A separate per-session write limit applies after session validation. With a shared reverse proxy, visitors can share the origin bucket. Deployments can add an edge rate limit using the customer IP available at that edge.

## Installation and verification

Apply the `20261230173500_customer_support_async_channels` migration before enabling chat. It extends the existing Issues customer-channel constraint and keeps email required for existing manual and email intake. Deploy the compatible API and website runtime before switching on the workspace setting. Before rolling back an API that lacks website and mobile channel support, pause chat and retain a compatible reader for stored tickets.

Use the isolated Helpdesk database for `support-tickets.int.test.ts`. It covers tenant, channel, and visitor boundaries, duplicate sends, paging, moderation, attachment access, response clocks, investigation redaction, and versioned confirmation.

For browser verification, set `SUPPORT_WEBSITE_CHAT_E2E=1`, point `API_URL` and `HELPDESK_E2E_WEB_ORIGIN` to the isolated API and website runtime on loopback, and point `DATABASE_URL` to the loopback `helpdesk_test_997` database. Run `pnpm --dir apps/e2e exec playwright test --config playwright.helpdesk.config.ts website-support-chat.e2e.spec.ts`. The fixture creates a synthetic site, reviewer and two separate visitor sessions. It checks keyboard entry, visible message submission, replay, visitor isolation, a confirmed reply, and browser return on desktop and phone.
