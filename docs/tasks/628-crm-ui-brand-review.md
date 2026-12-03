# 628 — CRM UI brand review

## Review scope

Review the CRM epic's rendered directories, pipeline editor/board, record tables, conversion,
notes/files, duplicate review and import/export flows before the final handoff. Preserve ticket
branches and keep feature PRs Draft until their relevant evidence and checks are complete.

## Standard

Use the shared Corely Inter typography, midnight primary and electric cyan accent; semantic
success/warning/danger tokens; theme-aware panels, borders and focus rings. Reuse public
`@corely/ui` controls and the shared CRUD floorplans rather than browser-default forms.
Sources: [shared UI](../frontend/shared-ui.md), [CRUD standard](../frontend/crud-ui-standard.md),
[theme tokens](../../packages/ui/src/theme-tokens.css) and
[UI review workflow](../../.agents/skills/ui-change/SKILL.md).

## Initial findings

Inspected the captured desktop pipeline/board and saved-view table, and the People/Companies,
notes and merge source/captures. These are existing implementation captures, not a fresh full
theme/device review.

- Main page typography and midnight/cyan shell follow the tokens.
- Native selects/checkboxes in pipeline, directory, saved-view and merge controls bypass the
  shared control shape, focus and selected-state styling. Lead conversion also needs its native
  company selector and optional-Deal checkbox aligned, with both Deal choices rechecked.
- Ad-hoc bordered panels and table separators use the Tailwind preflight border instead of
  the theme token. The live dark-theme probe measured `rgb(229, 231, 235)` for `.border` and
  `rgb(39, 49, 63)` for `.border.border-border`. In the generated stylesheet, the top-level
  token reset precedes preflight. Move the reset into the base layer and verify its consumers.
- Notes/file removal and identity archival use browser confirmation dialogs. Replace removal
  confirmation with the required shared dialog; align archival confirmation with shared controls.
- Identity details render an empty bordered definition list when no contact fields are present.
- Check semantic label contrast as well as color identity. The import review caught deep-red
  destructive text against the dark panel; #622 uses foreground text with semantic badge
  backgrounds. Shared accent/button and status-label contrast still needs a measured review.
- Directory and table scaffolding should use the shared list layout, empty states and action
  placement. Keep saved-view editing from overwhelming the browsing toolbar.
- Existing evidence is mainly English/dark. Fresh light/dark desktop and phone captures, keyboard
  focus, initial loading/reduced motion, empty/error, and dialog/action states remain required.

## Fresh browser evidence (2026-12-03)

The local Docker Backoffice used current UI sources and Tailwind preset. Chromium exercised
People, person details, empty Companies, new-person form and duplicate review in light/dark at
1440 × 900 and 390 × 844 (20 captured states). The browser run passed; directory/detail/form
observations reported no document horizontal overflow. Inter was computed on all inspected
pages. Escape closed duplicate review in each theme/viewport. This is a visual review and
navigation smoke check, not a full accessibility or backend authorization audit.

Evidence: [dark person](./628-assets/person-dark-1440.png),
[light mobile merge](./628-assets/merge-light-390.png),
[dark directory](./628-assets/people-dark-1440.png),
[light mobile form](./628-assets/new-person-light-390.png).

The dark person capture confirms overly bright panel outlines; the mobile merge capture
confirms native selects and the small native checkbox.

The subsequent #611 integration joined the pipeline/table and identity/import branches. Its fresh
[pipeline](./611-assets/desktop-pipeline-board.png) and
[table](./611-assets/table-desktop.png) captures confirm that the native pipeline selectors,
checkboxes and bright table separators still need correction. The
[phone table](./611-assets/table-mobile.png) needs the same control and border alignment.
Import styling and light/dark/locale evidence are in [#622](./622-crm-csv-import.md). Later epic
screens still require fresh review after implementation.

## Delivery plan

Apply import styling within #622. Deliver fixes to earlier feature screens through their owning
ticket branches/PRs or a scoped #628 follow-up, with accessible before/after evidence. Recheck
integrated routes after prerequisite branches are reconciled. This record does not mark the brand
review or epic complete.
