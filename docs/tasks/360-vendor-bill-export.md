# 360 Export vendor bill originals and linked adjustments

[Issue #360](https://github.com/Corely-AI/corely/issues/360) ·
[Bills #296](https://github.com/Corely-AI/corely/issues/296)

`360-vendor-bill-export` temporarily targets `359-vendor-bill-review`. Retarget to
`development` and rerun checks after #359 integrates. The bounded format uses the
repository's accountant ZIP pattern. Recipient acceptance remains open.

## Reuse and scope

Purchasing owns the bill and export snapshot. Documents supplies the original
through the same private read port used by #358. The ZIP uses the existing archive
library and safe CSV quoting. Batch snapshots and the latest exported row use
extension storage within the workspace. The bill lock and existing idempotency
storage protect batch replay and concurrent preparation. See the [format](../backend/vendor-bill-accountant-export.md).

## Verification

- The targeted test passed in disposable Docker PostgreSQL using synthetic private
  storage. It verifies concurrent preparation, stable ZIP bytes on replay, original
  bytes, workspace denial, formula-safe CSV, skipped rows and linked post-export voids.
- The focused Chromium journey passed in English and German at 1440 × 900 and
  Vietnamese at 390 × 844. It verifies a skipped row and downloads the ZIP through
  the workspace-scoped browser client with a synthetic API.

## UI review

[Prepared export, German desktop](360-assets/batch-de.png) ·
[Prepared export, Vietnamese phone](360-assets/batch-vi.png)
