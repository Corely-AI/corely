# Corely Docs Site (Mintlify)

Public, user-facing documentation for Corely lives in this directory.

## Prerequisites

- Node.js 20+
- pnpm (for running root scripts)

## Run locally

From this directory:

```bash
npx mint dev
```

From monorepo root:

```bash
pnpm docs:dev
```

Mintlify must be started from the directory that contains `docs.json` (`docs-site/`).

## Maintain translations

The manual uses the same ten locales as the main app. English lives at the site root. Each other language uses a locale directory. European Portuguese uses Mintlify’s `/pt` route for the app’s `pt-PT` locale.

When adding a guide, add its page and navigation entry at the same relative path in each locale. Keep links to guides in the reader’s language. Reuse shared screenshots where localized captures are unavailable, and label the language shown in the screenshot.

Run `pnpm docs:locales:check` from the monorepo root to verify locale coverage, matching navigation, and local links and assets. Use the Mintlify preview to check how each translated page renders.
