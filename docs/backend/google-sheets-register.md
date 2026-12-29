# Google Sheets register

Workspace administrators can connect a Google account and map reviewed vendor bills, expense receipts and employee claims to an existing Google Sheets register. The integration uses a workspace connection, a selected workbook and a tab, and separate enablement from Drive filing. No Drive archive is required.

## Set up the workbook

Open **Settings → Workspace → Google Sheets register** as a workspace administrator with `settings.integrations.manage`. Connect Google Sheets and select a workbook. You can enter the ID of a workbook that has already granted the Corely app access, or choose it with Google Picker. Select the tab and the row containing its column headings, then load the columns.

Map separate columns for document type, category, reference, received date, amount, currency and status. A link to the authenticated Corely detail page is optional. Label the approved, posted and paid source statuses to match Finance’s terminology. Leave Finance-owned settlement fields and formula columns unmapped. Save the mapping after loading its current header labels. To change periods, select the next workbook or tab and save its mapping.

## Publish from a reviewed record

Choose **Preview register export** on a reviewed source. The preview shows the selected workbook, tab and projected values. Expenses and claims contribute the approved category, document reference, received date, amount, currency and status without employee names, merchant names, notes, reimbursement or payment details.

- A new record inserts a row directly below the configured header. Corely writes the mapped cells in that new row. Existing field values and formulas are preserved.
- If the register already contains the reference, review the candidate rows and confirm one explicitly. Corely attaches the record identity to that row. Linking does not edit its cells, including formulas. If several rows match, select the intended row based on Finance’s register.
- A correction can be published as a separate row after preview and confirmation. The previous row remains linked to its original revision.
- Edit conflicts, missing rows, moved headers and locked cells are reported in the record panel. Restore the expected row or header in Sheets, or update the mapping in Corely, then refresh the preview. Pending operations and completed history remain visible.

Corely writes numeric amounts using the scale provided by the owning record and formats dates from typed spreadsheet serial numbers. It sends strings as literal values, including text that begins with an equals sign. It uses Google developer metadata to identify linked rows when they move. Google applies each publication batch atomically. Corely reads the register again to check the resulting marker and cells. When collaborators edit the workbook around publication, the independent provider edit can still cause a reported conflict. [Date and number formats](https://developers.google.com/workspace/sheets/api/guides/formats) · [Developer metadata](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.developerMetadata) · [Atomic Sheets updates](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/batchUpdate)

## Configure and pause an installation

Apply the additive integration-kind migration before enabling the API. Google Sheets remains optional until OAuth is configured and an administrator saves a mapping.

| Variable                            | Value                                                                                              |
| ----------------------------------- | -------------------------------------------------------------------------------------------------- |
| `GOOGLE_SHEETS_OAUTH_CLIENT_ID`     | Google OAuth web client ID                                                                         |
| `GOOGLE_SHEETS_OAUTH_CLIENT_SECRET` | OAuth client secret from the installation secret store                                             |
| `GOOGLE_SHEETS_OAUTH_REDIRECT_URI`  | Registered callback. Corely can derive `/integrations/google-sheets/callback` from `API_BASE_URL`. |
| `WEB_BASE_URL`                      | Backoffice public URL for the consent return and optional document links                           |
| `GOOGLE_SHEETS_PICKER_API_KEY`      | Browser-restricted API key, optional with the Picker app ID                                        |
| `GOOGLE_SHEETS_PICKER_APP_ID`       | Google Cloud project number, optional with the Picker key                                          |

Enable the Sheets API and, if using Picker, the Picker API in the OAuth project. Corely requests the recommended per-file `drive.file` scope. OAuth grants access to the selected workbook. Corely enforces the configured tab when reading and publishing. [Sheets OAuth scopes](https://developers.google.com/workspace/sheets/api/scopes) · [Google Picker setup](https://developers.google.com/workspace/drive/picker/guides/web-picker)

To pause writes, disconnect the workspace connection or remove the installation’s Sheets OAuth configuration. Existing Sheets rows, register history and manual CSV exports remain available. A provider request already accepted may complete while disconnecting. No reverse sync or cleanup of remote rows runs when disabling the integration.
