# Google Drive filing

Google Drive filing is an optional workspace integration for approved vendor bills, expenses and employee expense claims. The existing original downloads, exports and approval paths remain available.

## Connect a workspace

In **Settings → Workspace → Google Drive filing**, a user with `settings.integrations.manage` connects a Google account. In Google Picker, choose a writable folder in My Drive or a shared drive. When an administrator has already granted the Corely app access to a folder, they can enter its ID directly. Corely checks that the folder is accessible and writable to the connected account. Files inherit the destination folder’s access. Choose a folder with the appropriate audience before enabling automatic filing.

The naming template supports `{year}`, `{month}`, `{type}`, `{reference}`, `{kind}` and `{index}`. The date comes from the approved record. Employee claim and expense references use their Corely IDs. Original filenames, claimant names, merchant names and expense descriptions do not enter claim or expense names. The file extension follows the original type. Google Drive permits identical names. Corely distinguishes files by workspace, destination, source revision and document part.

Manual mode is the default. Explicitly confirm **File originals automatically on approval** to file original files following qualifying approvals after the setting is saved. Automatic filing stops when the stored authorizer loses the permissions for the record or when the account or folder no longer permits writes.

## File a document and find it later

The Google Drive card on the source record previews the destination and file names. Select the originals to file. A vendor bill can also file a separate PDF summary generated from its saved revision. A summary is opt-in and does not change the original. Source details require the existing source permissions and integration access. Claims also require the existing bookkeeping permission.

Keep the record open to see pending, filed and failed status. Use **Open in Drive** to view the copy with the Google account’s existing access. **Check location** checks the stored file’s identity and parent folder. A moved or missing file is shown as failed. Restoring a moved file to the selected folder and checking the location again can restore its filed status. Retry uses the same reserved Google file ID, including after an interrupted response. Corely does not move or delete files to repair a job.

A correction supersedes the older revision’s filing state and preserves its history. A changed destination prevents work queued against an outdated configuration from filing to the old folder. Reconnect with the same account to resume, or explicitly validate and save a destination when connecting a different account. Disconnect stops new writes and preserves filing history and original exports. Access already granted in Google Drive is managed in Google Drive.

## Configure an installation

Apply the backend migration before running the new API. Leave the Google Drive OAuth settings blank to keep new connections unavailable. To enable the feature, configure:

| Variable                           | Value                                                                                                                   |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `GOOGLE_DRIVE_OAUTH_CLIENT_ID`     | Google OAuth web client ID                                                                                              |
| `GOOGLE_DRIVE_OAUTH_CLIENT_SECRET` | OAuth client secret, managed through the installation’s secret store                                                    |
| `GOOGLE_DRIVE_OAUTH_REDIRECT_URI`  | Registered public callback URI. When omitted, Corely derives `/integrations/google-drive/callback` from `API_BASE_URL`. |
| `WEB_BASE_URL`                     | Backoffice public URL used to return the authenticated browser to workspace settings                                    |
| `GOOGLE_DRIVE_PICKER_API_KEY`      | Browser-restricted API key for Google Picker, optional with the app ID                                                  |
| `GOOGLE_DRIVE_PICKER_APP_ID`       | Google Cloud project number for Google Picker, optional with the API key                                                |

Keep the existing installation integration encryption key configured. Corely uses the integration credential store and requests the per-file `drive.file` scope along with Google account identification. It supplies no Drive permission change endpoints. A folder ID alone does not grant access. The Google Drive and Picker APIs must be enabled in the OAuth project when using Google Picker. [Google Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) · [Shared drive support](https://developers.google.com/workspace/drive/api/guides/enable-shareddrives) · [Picker folder view](https://developers.google.com/workspace/drive/picker/reference/picker.docsview)

To pause rollout for one workspace, return to manual mode or disconnect its integration. To pause new writes across an installation, disable the Drive OAuth configuration while keeping the additive migration and existing credentials and filing history. A write already accepted by Drive may finish while disconnecting. No remote file removal is part of rollback.
