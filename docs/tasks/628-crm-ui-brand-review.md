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
  token reset precedes preflight. Make preflight use the shared theme border and verify its consumers.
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

## Implemented brand slice

Related to [#628](https://github.com/Corely-AI/corely/issues/628), parent #611.
Branch `628-crm-brand-alignment`; temporary PR base `611-crm-integration` at
`61c9aca3` ([integration PR #646](https://github.com/Corely-AI/corely/pull/646)).
This slice aligns the already integrated screens. The remaining upgrade, performance, license,
communication/reporting and final accessibility work stays open.

- Shared Select and Checkbox controls replace native controls in pipelines, Deal tables,
  identity/company/merge forms, lead conversion, account forms and sequence editors. A small CRM
  Select wrapper encodes every value with a prefix, preserving explicit empty choices without
  colliding with arbitrary IDs. Import mapping uses the same wrapper.
- People/Companies use the shared CRUD list, responsive table, skeleton, empty state and row
  actions. Email/phone remain available on phones; identity details omit the empty contact panel.
- View customization is collapsed by default; phone filters use two columns. Sequence detail actions
  stack below the heading on phones so titles keep their width. Status choices and labels are localized, with
  semantic token backgrounds and readable foregrounds. German directory actions say “Öffnen”.
- Archival uses a shared alert dialog; file/view deletion uses ConfirmDeleteDialog. Escape/cancel
  return focus to the initiating controls. Duplicate review now uses DialogTrigger so Escape
  restores focus. Pipeline and conversion dialogs include descriptions.
- The Tailwind preset sets `borderColor.DEFAULT` to `hsl(var(--border))`. Moving the token reset
  into `@layer base` broke standalone token consumers that do not declare `@tailwind base`;
  the preset corrects preflight while preserving those consumers and explicit border colors.
- The new view-deletion browser check reproduced a successful empty HTTP response being parsed
  as JSON, leaving the view selected with a false error. The owning client now skips JSON parsing
  for that response, and the browser verifies removal and the current-table selection.

## Verification and evidence

Task-owned Docker API/PostgreSQL/storage and Backoffice; synthetic fixture tenants only.
Chromium covered the existing pipeline, CSV import, conversion, directory, merge, timeline/files
and table/view journeys. The dedicated brand flow checks both light/dark themes at 1440 × 900
and 390 × 844, Inter typography, matching implicit/explicit theme borders, no document overflow,
empty contact panels, keyboard Select/Escape/focus return and a delayed phone table skeleton with
reduced motion. German/Vietnamese phone directory captures supplement the import locale checks.

Both Backoffice and public-web production builds passed. A production public-web container also
rendered its homepage in both themes/viewports: implicit and explicit borders matched
`rgb(225, 231, 239)` in light and `rgb(39, 49, 63)` in dark, with Inter and no document overflow.
Scoped source lint passed with ten warnings; Web Shared typecheck passed. Web Features typecheck still reports the same five
Cash/People test errors outside CRM. No migration or remote database change was needed.
Ten distinct repository Chromium scenarios passed across the targeted runs: pipeline, CSV import,
conversion, identity CRUD, merge, timeline/files, table/views, brand review, account CRUD and sequence
creation. Two additional rendered smoke checks passed for public-web and account/sequence controls.
The latter exercised both themes/viewports, disabled read mode, changing a manual step locally and
canceling back to its original value. These are separate runs, not a single full-suite pass.

Before evidence is linked above. After evidence:

- [Dark directory](./628-assets/after-people-dark-1440.png),
  [dark detail](./628-assets/after-person-dark-1440.png).
- [German phone directory](./628-assets/after-people-de-390.png),
  [Vietnamese phone directory](./628-assets/after-people-vi-390.png),
  [reduced-motion loading](./628-assets/after-people-loading-390.png).
- [Phone duplicate review and focused Select](./628-assets/after-merge-light-390.png),
  [phone person form](./628-assets/after-new-person-light-390.png).
- [Pipeline board](./628-assets/pipeline-board-desktop.png),
  [phone stage retirement](./628-assets/pipeline-retirement-mobile.png),
  [phone conversion](./628-assets/conversion-mobile.png).
- [Deal table](./628-assets/table-desktop.png), [phone table](./628-assets/table-mobile.png),
  [phone browsing toolbar](./628-assets/table-mobile-toolbar.png).
- [Phone sequence editor](./628-assets/sequence-dark-390.png),
  [account form](./628-assets/account-light-1440.png).
- [Public-web dark desktop](./628-assets/public-dark-1440.png),
  [public-web light phone](./628-assets/public-light-390.png).

The reviewed captures show shared token/control/layout alignment. This does not certify universal
WCAG conformance, all color combinations, every legacy card interaction, scale, multi-instance
background execution, or future epic screens. No sequence enrollment or external message was sent.
Keep Draft while prerequisite PRs and the wider #628 acceptance work remain incomplete.

## Integrated follow-up (2026-12-04)

Reconciled the brand branch with #646 at 3b33dfa8, preserving reviewed company selection/retry
snapshots, saved-view guards, loading rows, drag cancellation and access checks. The account help
text now describes shared contact information in English/German/Vietnamese.

The wider rendered review found additional legacy palette values in account badges, Activity
outcomes, timeline bubbles, board headers and the email-settings warning. These now use shared
semantic tokens. Native time/date editors follow the active color scheme, and the time field has
an explicit localized label. Configured stage-color markers remain available. Account rows are native links
with a visible keyboard focus ring, and status/type labels are localized in account details.
Board add actions use the shared Button and localized accessible names.

The phone create pages exposed a squeezed Deal heading and clipped Activity submit action.
A shared CRM create-page header now stacks heading and actions on narrow screens while
preserving both submission flows. The Deal detail header precedes its automation card, wraps
actions/metadata without stray separators, and uses the correct probability label. Timeline
filters sit below their description in a horizontal scroll area.

Verification is recorded across targeted runs:

- Eight integrated Chromium journeys passed together (4.4m): brand, conversion, CSV import,
  identity CRUD, merge, notes/files, pipeline ordering and table/views.
- Four legacy checks passed after the palette changes: notes, pipelines, account CRUD and sequence
  creation. Deal won/lost passed; a stage selector visibility timeout passed unchanged on its
  isolated rerun. Deal quick-create also passed after the shared-header extraction.
- The new create-page regression covers both forms, two themes, desktop/phone and EN/DE/VI:
  24 layout cases, checking fully visible headings/actions and document overflow.
- Table/board/identity units passed 15 cases. Activity parser/picker units passed three, including
  submission through the shared header. Updated their fixtures for current permissions, picker
  labels and single-related-record selection behavior.
- Backoffice production build passed. Web Features typecheck still reports the five recorded
  Cash/People test errors outside CRM. Normal commit hooks remain required.
- The supporting API integration passed 53 distinct PostgreSQL cases across the recorded runs,
  plus API build/type checks; seven separately gated app-management cases were skipped.
  See [integration validation](./611-crm-integration.md). This UI follow-up adds no migration.

The broader rendered sweep covers dashboard, default board, Deal details, new Deal/Activity,
Activities, empty Leads, new Lead, Accounts/detail/edit, Sequences/new Sequence and email settings,
at 1440 × 900 and 390 × 844 in both themes: 56 page states passed, with Inter and no document
overflow in each. Four extra captures show the scrolled timelines. Font/overflow checks accompany screenshots; finite
animations are disabled for stable captures. This is a layout/theme review, not a latency benchmark
or a complete interaction audit of those routes.

Additional evidence:

- Before: [clipped Activity action](./628-assets/before-create-activity-phone.png),
  [squeezed Deal heading](./628-assets/before-create-deal-phone.png).
- After: [Activity phone](./628-assets/create-activity-light-en-phone.png),
  [Vietnamese dark Activity](./628-assets/create-activity-dark-vi-phone.png),
  [German Deal](./628-assets/create-deal-light-de-phone.png),
  [dark Deal](./628-assets/create-deal-dark-en-phone.png).
- [Deal desktop](./628-assets/deal-detail-light-desktop.png),
  [Deal phone](./628-assets/deal-detail-dark-phone.png),
  [timeline desktop](./628-assets/timeline-light-desktop.png),
  [timeline phone](./628-assets/timeline-dark-phone.png).
- [Default board](./628-assets/legacy-board-dark-desktop.png),
  [focused account link](./628-assets/legacy-account-list-dark-desktop.png),
  [account phone](./628-assets/legacy-account-dark-phone.png),
  [Activities phone](./628-assets/legacy-activities-dark-phone.png).
- [Dashboard phone](./628-assets/legacy-dashboard-light-phone.png),
  [new Lead](./628-assets/legacy-new-lead-dark-phone.png),
  [Sequences](./628-assets/legacy-sequences-dark-phone.png),
  [email settings](./628-assets/legacy-email-dark-phone.png).

Synthetic local data only. No provider message, sequence enrollment, deployment or remote database
change was performed. Keep Draft for prerequisites, required checks and the remaining #628
hardening. Review new epic screens as they are implemented.
