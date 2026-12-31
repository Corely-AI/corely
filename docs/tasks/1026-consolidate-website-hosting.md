# #1026 Consolidate published website hosting

[Issue #1026](https://github.com/Corely-AI/corely/issues/1026) targets development.
The existing Backoffice deployment now builds the Vite shell and the Next.js
website routes together. Published websites use `/sites/<workspaceSlug>`.
The existing `/w` Backoffice routes remain available to CMS, rentals and
coaching. The standalone workspace project was removed.

The API resolves chat on the exact shared production host from the published
site path and continues to verify the site and workspace. The same-origin web
proxy forwards scoped chat cookies. Legacy HTML is sanitized at the render
boundary. Generated signing HTML is reachable through its existing public path.

## Verification

- 36 focused tests passed for route selection, CMS HTML, template rendering,
  signing and CLI ingress. The architecture and whitespace checks passed.
- The combined Vite and Next.js production build passed. The Docker API built
  and ran against disposable PostgreSQL after 43 development migrations.
- Loopback HTTP checks served Backoffice, legacy workspace CMS, OpenBuk and
  signing paths, served the website via Next.js and denied direct access to
  the internal renderer and generated signing HTML.
- Both Chromium journeys passed against the same built host at 1440 × 900
  and 390 × 844. They covered two visitors, reviewer approval, replay,
  attachment recovery and the published path on the production origin
  against the synthetic API fixture. Release requires no new database migration.

## Browser evidence

- [Visitor sees the reviewed reply on desktop](1026-assets/chat-return-desktop.jpg)
- [Visitor sees the reviewed reply on phone](1026-assets/chat-return-phone.jpg)
- [Backoffice reply confirmation on phone](1026-assets/review-phone.jpg)
