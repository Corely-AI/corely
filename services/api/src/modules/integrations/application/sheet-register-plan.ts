import { RegisterFields, type RegisterField, type SheetPreview } from "@corely/contracts";
import { stableDigest } from "../../../shared/utils/stable-digest";
import type { RegisterFacts } from "../public/register-source";
import {
  SheetFailure,
  type SheetGrid,
  type SheetWriteCell,
} from "../infrastructure/providers/google-sheets-client";
import type { StoredSheetMapping } from "../infrastructure/prisma/sheet-register-store";

export function sheetHeaders(grid: SheetGrid, row: number) {
  const values = grid.rows.get(row - 1);
  const headers = values
    ? [...values].flatMap(([column, cell]) => {
        const label = cell.userEnteredValue?.stringValue?.trim();
        return label && column < 200 ? [{ column, label }] : [];
      })
    : [];
  return { headers, headersVersion: stableDigest(headers) };
}

export const daysSinceSheetsEpoch = (iso: string) =>
  (Date.parse(iso + "T00:00:00.000Z") - Date.UTC(1899, 11, 30)) / 86_400_000;

type Projected = { field: RegisterField; header: string; value: string | number | null };
export function sheetProjection(
  mapping: StoredSheetMapping,
  facts: RegisterFacts,
  browserBase?: string
) {
  const cells: Record<RegisterField, string | number | null> = {
    type: facts.type,
    category: facts.category,
    reference: facts.reference,
    received: daysSinceSheetsEpoch(facts.received),
    amount: facts.minor / 10 ** facts.scale,
    currency: facts.currency,
    status: mapping.labels[facts.status],
    link: browserBase ? new URL(facts.path, browserBase).toString() : null,
  };
  if (!Number.isSafeInteger(facts.minor) || !Number.isInteger(cells.received)) {
    throw new SheetFailure("configuration");
  }
  const values: Projected[] = [];
  const writes: SheetWriteCell[] = [];
  for (const field of RegisterFields) {
    const column = mapping.columns[field];
    if (column === null) continue;
    const value = cells[field];
    const header = mapping.headers.find((part) => part.column === column)?.label ?? field;
    values.push({ field, header, value });
    if (value !== null) writes.push({ column, value, date: field === "received" });
  }
  return { values, writes };
}

const valueAt = (
  value: { numberValue?: number; stringValue?: string; boolValue?: boolean } | undefined
) => value?.numberValue ?? value?.stringValue ?? value?.boolValue ?? null;

export function rowSignature(grid: SheetGrid, mapping: StoredSheetMapping, row: number) {
  const cells = grid.rows.get(row);
  return stableDigest(
    RegisterFields.flatMap((field) => {
      const column = mapping.columns[field];
      return column === null ? [] : [cells?.get(column)?.userEnteredValue ?? null];
    })
  );
}

export function matchCandidates(
  grid: SheetGrid,
  mapping: StoredSheetMapping,
  facts: RegisterFacts
): SheetPreview["candidates"] {
  const used = new Set(grid.markers.map(({ row }) => row));
  const reference = facts.reference.trim().toLocaleLowerCase("en-US");
  return [...grid.rows].flatMap(([row, cells]) => {
    if (row < mapping.headerRow || used.has(row)) return [];
    const key = valueAt(cells.get(mapping.columns.reference)?.effectiveValue);
    const kind = valueAt(cells.get(mapping.columns.type)?.effectiveValue);
    if (
      String(key ?? "")
        .trim()
        .toLocaleLowerCase("en-US") !== reference ||
      (kind &&
        String(kind).trim().toLocaleLowerCase("en-US") !== facts.type.toLocaleLowerCase("en-US"))
    )
      return [];
    return [
      {
        row: row + 1,
        signature: rowSignature(grid, mapping, row),
        values: RegisterFields.flatMap((field) => {
          const col = mapping.columns[field];
          return col === null
            ? []
            : [field === "link" ? null : valueAt(cells.get(col)?.effectiveValue)];
        }),
      },
    ];
  });
}

export function assertInsertAllowed(grid: SheetGrid, row: number, columns: number[]) {
  if (row > grid.rowCount || columns.some((column) => column >= grid.columnCount)) {
    throw new SheetFailure("configuration");
  }
  if (
    grid.protected.some(
      (range) =>
        row >= (range.startRowIndex ?? 0) &&
        row < (range.endRowIndex ?? Infinity) &&
        columns.some(
          (column) =>
            column >= (range.startColumnIndex ?? 0) && column < (range.endColumnIndex ?? Infinity)
        )
    )
  ) {
    throw new SheetFailure("protected");
  }
}

export function writtenValuesStillMatch(grid: SheetGrid, row: number, cells: SheetWriteCell[]) {
  const stored = grid.rows.get(row);
  return cells.every(
    ({ column, value }) =>
      valueAt(stored?.get(column)?.userEnteredValue) === value &&
      !stored?.get(column)?.userEnteredValue?.formulaValue
  );
}
