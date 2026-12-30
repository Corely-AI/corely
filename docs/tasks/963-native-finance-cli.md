# #963 Native finance commands for Corely CLI

- Issue [#963](https://github.com/Corely-AI/corely/issues/963), part of [#944](https://github.com/Corely-AI/corely/issues/944).
- Branch `963-native-finance-cli`, based on `development`. Reuses the native [Documents](../backend/finance-documents.md) and [register](../backend/finance-register.md) owners from #953 and #954.
- Adds CLI register filters, exact owner lookup with permitted history, document metadata and downloads, replay-safe supporting uploads to supplier bills and ordinary expenses, and Purchasing's accounting export.
- Preserves existing receipt and Inbox commands. CLI access is enabled per API method and the browser ingress forwards only the corresponding methods and paths. Uploads require explicit confirmation and both document and owner write permissions.

The [CLI guide](../backend/corely-cli.md#finance-register-and-supporting-documents) describes commands, filters, and replay keys. This ticket changes the terminal surface. Verification uses a locally packed CLI with synthetic workspaces and captures only sanitized outputs.
