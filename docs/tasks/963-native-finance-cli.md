# #963 Native finance commands for Corely CLI

- Issue [#963](https://github.com/Corely-AI/corely/issues/963), part of [#944](https://github.com/Corely-AI/corely/issues/944).
- Branch `963-native-finance-cli`, based on `development`. Reuses the native [Documents](../backend/finance-documents.md) and [register](../backend/finance-register.md) owners from #953 and #954.
- Adds CLI register filters, exact owner lookup with permitted history, document metadata and downloads, replay-safe supporting uploads to supplier bills and ordinary expenses, and Purchasing's accounting export.
- Preserves existing receipt and Inbox commands. CLI access is enabled per API method and the browser ingress forwards only the corresponding methods and paths. Uploads require explicit confirmation and both document and owner write permissions.

The [CLI guide](../backend/corely-cli.md#finance-register-and-supporting-documents) describes commands, filters, and replay keys. This ticket changes the terminal surface. Verification uses a locally packed CLI with synthetic workspaces and captures only sanitized outputs.

## Local verification

Use Node.js 22.19 or newer. Build the contracts and CLI, then create and unpack a private local tarball. Point `FINANCE_CLI_TEST_PACKED_BIN` to its `package/dist/index.mjs` with the CLI runtime dependencies installed. Set `FINANCE_DOCUMENTS_TEST_DATABASE_URL` to a disposable migrated local PostgreSQL database.

```sh
pnpm --filter @corely/contracts build
pnpm --filter corely-cli build
pnpm --filter corely-cli pack --pack-destination <local-directory>
DATABASE_URL="$FINANCE_DOCUMENTS_TEST_DATABASE_URL" FORCE_FULL_INT=1 \
  pnpm exec vitest run --workspace ./vitest.workspace.int.ts --maxWorkers 1 --minWorkers 1 finance-documents.int.test.ts
```

The fixture used native Nest owner services, the OS keyring, and two synthetic workspaces in Docker PostgreSQL. A local transport sent the packed CLI requests to the fixture and supplied synthetic bytes for signed storage requests. The storage boundary asserted that no Corely authorization or cookie header arrived.

```text
Packed CLI: primary register, secondary isolation, overdue bill, owner history, Inbox and original PDF verified.
Packed CLI: upload confirmation, exact replay, foreign workspace denial, supporting PDF and accounting ZIP verified.
Test Files  1 passed (1)
Tests  14 passed (14)
```

## Supporting files in the catalog

Authorized users can find a supplier bill or ordinary expense by the filename of a supporting document even when the record has no original document. A PostgreSQL regression covers owner metadata, literal filename search, workspace isolation, and the Documents read permission. The packed CLI verification also searches the newly uploaded file.

The Backoffice browser inspection used synthetic API responses. The 1440 × 900 desktop flow exercised the empty result, filename filter, and matching expense. The 390 × 844 phone flow opened and verified the supporting file and expense link. The suite exercised authorization independently over real HTTP and PostgreSQL.

- [Desktop supporting document search](963-assets/desktop-supporting-expense-search.png)
- [Phone supporting document detail](963-assets/phone-supporting-expense-detail.png)
