# Student and guardian portal

Students and guardians open `https://app.corely.one/w/<workspace>/portal` to see class materials and
invoices. The screens are in `apps/web/src/modules/portal`. They use `/portal` routes of the API.

- **Sign-in** is a code sent by email. It is separate from the Backoffice sign-in, and the portal
  does not use the Backoffice layout.
- **Session.** The API keeps the refresh token in the HttpOnly cookie `portal_refresh_token`. The
  browser stores the user and the workspace, not the access token. All workspaces share one origin
  and one cookie, so the portal accepts a session only on the address of the workspace it was opened
  for. Signing in to another workspace's portal replaces the earlier session.
- **Links.** The Backoffice links to the portal on the host in use. Invitation emails use
  `WEB_BASE_URL`.
- **Requirement.** The workspace must be published, as for other `/w/<workspace>` pages.

## Previous addresses

The portal was a separate app at `https://<workspace>.portal.corely.one`. `apps/web/vercel.json`
redirects that address and `https://portal.corely.one/w/<workspace>` to the new one. The redirects
work only for hostnames assigned to a `corely-web` deployment. `*.portal.corely.one` and
`portal.corely.one` had no Vercel project on 2027-01-02, so assign both during a release, as
described for aliases in the
[release runbook](../../.agents/skills/release/references/app-corely-one-cli.md).
