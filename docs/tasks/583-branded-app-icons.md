# 583 Corely app artwork

## Tracking and outcome

[Issue #583](https://github.com/Corely-AI/corely/issues/583) covers the approved app artwork for the refreshed homepage, App Center, and the focused app switcher and headers. Branch `583-branded-app-icons` targets `main` at the [homepage refresh merge](https://github.com/Corely-AI/corely/pull/580).

## Reuse and scope

The homepage and shared `AppLogo` use 26 SVGs from `assets/app-icons`. The six homepage previews reuse their marks in their dialogs and workflow illustrations. App Center and the focused shell resolve their artwork by runtime app ID, so apps with shared legacy icon keys get distinct marks. The existing manifest metadata supplies the fallback for future entries without dedicated artwork.

## Verification

- Fresh Vite production builds for `@corely/landing` and `@corely/web` served through a local Docker static preview.
- App directory, Backoffice directory, standalone launcher, app switcher, and focused shell Vitest suites passed all 38 tests.
- The landing and shared web package typechecks and the scoped formatting check passed.
- The full web typecheck reports two existing `knowledge.procedures` errors in the Requests form. The form and workspace capability declaration match the base. The push uses the repository's documented `HUSKY=0` override with scoped verification.

## UI/UX evidence

Chromium at 1440×1000 and 390×844. On the landing page, checked all six marks, filtering, app preview dialogs, Escape focus return, workflow tabs, and phone layout. In Backoffice `/apps`, used a synthetic workspace to check that all 24 marks loaded, local search, the German phone layout, and Invoice launch. In the focused Invoice shell with local Vite origins, checked the Invoice mark and opening and closing the branded HR switcher by keyboard.

- Landing [desktop](../frontend/images/branded-app-icons/homepage-desktop.png) and [phone](../frontend/images/branded-app-icons/homepage-phone.png)
- App Center [desktop](../frontend/images/branded-app-icons/app-center-desktop.png) and [German phone](../frontend/images/branded-app-icons/app-center-phone-de.png)
- [Focused switcher](../frontend/images/branded-app-icons/app-switcher-desktop.png)
