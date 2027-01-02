# Student and guardian portal

Students and guardians open `https://app.corely.one/w/<workspace>/portal` to see class materials and
invoices. The screens are in `apps/web/src/modules/portal`. They use `/portal` routes of the API.

- **Sign-in** is a code sent by email. It is separate from the Backoffice sign-in, and the portal
  does not use the Backoffice layout.
- **Session.** Each login has its own HttpOnly refresh cookie. The browser stores the login ID,
  user and workspace. The API checks that all three match the session before refreshing or signing
  out. A new login on the same web origin replaces the earlier one and returns its other tabs to
  sign-in.
- **Links.** The Backoffice links to the portal on the host in use. Invitation emails use
  `WEB_BASE_URL`.
- **Requirement.** The workspace must be published, as for other `/w/<workspace>` pages.

## Previous addresses

The portal was a separate app at `https://<workspace>.portal.corely.one`. `apps/web/vercel.json`
redirects that address and `https://portal.corely.one/w/<workspace>` to the new one. The redirects
work only for hostnames assigned to a `corely-web` deployment. `*.portal.corely.one` and
`portal.corely.one` had no Vercel project on 2027-01-02, so assign both during a release, as
described for aliases in the
[portal cutover instructions](../../.agents/skills/release/references/app-corely-one-cli.md#student-portal-cutover).
