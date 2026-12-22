# #850 Deal board guidance

[Issue #850](https://github.com/Corely-AI/corely/issues/850) extends the [Deals board epic](https://github.com/Corely-AI/corely/issues/838) after #845. The draft targets `development`.

An open deal with an overdue visible follow-up or more than 10 days since its last visible activity offers a guidance dialog. It shows the date of the last visible activity, the next follow-up deadline, the expected closing date, and when CRM checked the evidence. The dialog explains the limits of recorded activity and links to the deal and available manual actions.

The optional suggestion uses the existing workspace CRM AI setting and model provider. The model receives only dates and deterministic flags for the selected deal. Its output is limited to one predefined task intent. An existing dated follow-up takes precedence over a fresh draft. The rep can edit a suggested task and choose its due date before separately confirming creation. The reviewed command checks permissions, the AI setting, proposal expiry, and deal state.

## Verification

- Signed-in Chromium checked on-demand loading and focus restoration by keyboard, the workspace setting disabled, and the localized phone dialog in English, German and Vietnamese. A fixture supplied the suggestion, and the real approval endpoints created the task and refreshed the board.
- Seven PostgreSQL integration tests passed for visible evidence, provider fallback, revoked access, deal closure during review, and retry-safe confirmation.
- The API build, web package typecheck, and architecture check passed. A live model provider, physical phones, Firefox and Safari were outside this run.

## UI evidence

- [Desktop guidance with AI disabled](./850-assets/desktop-guidance-fallback.png)
- [Phone suggestion](./850-assets/phone-guidance.png)
- [Phone task confirmation](./850-assets/phone-reviewed-task.png)
- [German phone guidance](./850-assets/phone-guidance-de.png)
- [Vietnamese phone guidance](./850-assets/phone-guidance-vi.png)
