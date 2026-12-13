# Vendor bill accountant export

In **Purchasing → Vendor bills**, select **Export vendor bills**. Choose up to
five workspace bills with private originals, prepare the batch and download its
ZIP. The batch lists any skipped items and links back to a prior batch when it
already contains the same bill revision. A bill enters export history once its
ZIP is successfully generated. If an original is unavailable, you can retry
after restoring the file or prepare a new batch with the available bills.
If another batch exported a newer version while this one was pending, prepare
a fresh batch. The dialog also lists recent batches.
Share the ZIP through your existing accountant handoff.

## ZIP contents

- `bills.csv` contains the IDs, currency, amount scale, status, and amounts.
  Amounts are integers in the stated amount scale. For example, `5000` with
  scale `2` means 50 major currency units.
- `manifest.json` adds the batch ID, workspace, preparation time, source revision,
  posting evidence, skipped rows, and hashes of the archived originals.
- `originals/` contains the private invoice file for each exported row.

For reconciliation, key each exported record by `rowId` and use `billId` to group
its history. Reusing the batch reproduces the same records and original files.
When a bill's exportable facts change, the new row links to the previously
exported row and batch. `liabilityChangeMinor` gives the change in liability.
For a void, the effective liability and due amount are zero and the original
invoice amount remains in `originalMinor`.

## Recipient validation

The ZIP is a manual handoff based on Corely's invoice accountant export pattern.
It carries preparation evidence. Actual receipt or acceptance is confirmed with
the recipient. Before adopting the format, review a sample ZIP with the intended
accountant and confirm how they identify replays, process rejected rows, and
apply replacement rows to a previously imported liability.
