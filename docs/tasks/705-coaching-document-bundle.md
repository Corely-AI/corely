# Download coaching documents in Backoffice

[Issue #705](https://github.com/Corely-AI/corely/issues/705) adds a document page linked from the booking receipt and confirmation email. Enter the email used to book and follow the link sent to that address. The link expires after 30 minutes. Requesting a fresh link replaces the existing one.

The verified booking can expose the issued invoice, original sealed Corely Sign agreement, submitted preparation answers and submitted debrief answers. Download those individually or together. The bundle includes a readable copy of the signed agreement and carries the byte-for-byte original as an embedded attachment. Each download reads the current verified records. Staff evidence and private session notes are outside the document allowlist.

## Browser verification

Chromium rendered the Backoffice route with synthetic API responses. The walkthrough downloaded the file, opened an expired link on a phone viewport, requested a replacement and saw the email confirmation message.

- [Client documents at 1200 px](705-assets/client-documents.png)
- [Expired link recovery at 390 px](705-assets/request-fresh-link.png)
- [Rendered pages from a synthetic four-document bundle](705-assets/bundle-page-preview.png)

The PDF tests check the original agreement bytes, document freshness and access for an expired, replaced, cross-workspace or different-booking grant.

The connected API dependency-injection smoke test and concurrent paid Booking hold test passed on the combined branch with a migrated disposable PostgreSQL database. The browser walkthrough used fixtures for Stripe and email, so live provider delivery remains unverified.
