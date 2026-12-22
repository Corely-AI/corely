# #850 Deal board guidance

[Issue #850](https://github.com/Corely-AI/corely/issues/850) extends the [Deals board epic](https://github.com/Corely-AI/corely/issues/838) after #845. [PR #865](https://github.com/Corely-AI/corely/pull/865) is stacked on [PR #866](https://github.com/Corely-AI/corely/pull/866).

An open deal with an overdue visible follow-up or more than 10 days since its last visible activity offers a guidance dialog. When a successful activity lookup has no visible history, the deal creation date supplies the age evidence. It shows the date of the last visible activity, the next follow-up deadline, the expected closing date, and when CRM checked the evidence. The dialog explains the limits of recorded activity and links to the deal and available manual actions.

The optional suggestion uses the existing workspace CRM AI setting and model provider. The model receives only dates and deterministic flags for the selected deal. Its output is limited to one predefined task intent. A dated follow-up or an open task takes precedence over a fresh draft. The rep can edit a suggested task and choose its due date before separately confirming creation. The reviewed command checks permissions, the AI setting, proposal expiry, and deal state.

## Verification

- Signed-in Chromium opened guidance from an owner-grouped card, checked the disabled AI fallback and keyboard focus restoration, and rendered the localized phone dialog in English, German and Vietnamese. A fixture supplied the suggestion. The real approval endpoints created the task, and the card showed the task after the rep returned to stage grouping.
- PostgreSQL coverage comes from the reviewed follow-ups and deal board signals suites. The follow-up suite checks evidence, provider fallback, unscheduled open tasks, revoked access, deal closure, and safe retries after task creation.
- The API build, web package typecheck, and architecture check passed. A live model provider, physical phones, Firefox and Safari were outside this run.

## UI evidence

- [Desktop owner-grouped guidance with AI disabled](./850-assets/desktop-guidance-fallback.png)
- [Phone suggestion using the deal creation date](./850-assets/phone-guidance.png)
- [Phone task confirmation](./850-assets/phone-reviewed-task.png)
- [German phone guidance](./850-assets/phone-guidance-de.png)
- [Vietnamese phone guidance](./850-assets/phone-guidance-vi.png)
