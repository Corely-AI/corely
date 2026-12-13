import {
  currencyMinorUnitDigits,
  type ExpenseClaimExport,
  type ExpenseClaimExportLine,
} from "@corely/contracts";
import { safeCsvCell } from "../../../../shared/utils/safe-csv";

/** Signed decimal amount in the currency, for example -8950 EUR cents → "-89.50". */
export function decimalAmount(amountCents: number, currency: string) {
  const digits = currencyMinorUnitDigits(currency);
  const value = String(Math.abs(amountCents)).padStart(digits + 1, "0");
  const whole = value.slice(0, value.length - digits);
  return `${amountCents < 0 ? "-" : ""}${whole}${digits ? `.${value.slice(-digits)}` : ""}`;
}

type Column = { name: string; value: (line: ExpenseClaimExportLine) => string; numeric?: true };

/** CSV schema v1: UTF-8 with BOM, comma separated, CRLF, one row for each line of the batch. */
const columns: Column[] = [
  { name: "line_number", value: (line) => String(line.number), numeric: true },
  { name: "line_id", value: (line) => line.id },
  { name: "line_type", value: (line) => line.type },
  { name: "claim_id", value: (line) => line.claimId },
  { name: "submission_number", value: (line) => String(line.submissionNumber), numeric: true },
  { name: "employee", value: (line) => line.employeeName },
  { name: "expense_date", value: (line) => line.expenseDate },
  { name: "merchant", value: (line) => line.merchant },
  { name: "category", value: (line) => line.category },
  { name: "purpose", value: (line) => line.purpose },
  {
    name: "amount",
    value: (line) => decimalAmount(line.amountCents, line.currency),
    numeric: true,
  },
  { name: "currency", value: (line) => line.currency },
  {
    name: "allocation",
    value: (line) =>
      line.allocationLabels.map(({ type, values }) => `${type}: ${values.join(", ")}`).join("; "),
  },
  { name: "approved_at", value: (line) => line.approvedAt ?? "" },
  { name: "approved_by", value: (line) => line.approvedByName ?? "" },
  { name: "paid_on", value: (line) => line.paidOn ?? "" },
  { name: "payment_reference", value: (line) => line.reference ?? "" },
  { name: "reverses_line_id", value: (line) => line.reversesLineId ?? "" },
  { name: "reverses_export", value: (line) => String(line.reversesBatchNumber ?? "") },
  { name: "receipt_files", value: (line) => line.receipts.map(({ name }) => name).join(" | ") },
  {
    name: "receipt_sha256",
    value: (line) => line.receipts.map(({ sha256 }) => sha256).join(" | "),
  },
  { name: "missing_receipt_reason", value: (line) => line.missingReceiptReason ?? "" },
];

/** Render a stored batch. The same batch always gives the same file. */
export function renderClaimExportCsv(batch: ExpenseClaimExport) {
  const header = ["schema_version", "export_id", "export_number", "export_created_at"];
  const prefix = [String(batch.schemaVersion), safeCsvCell(batch.id), String(batch.number)];
  const rows = batch.lines.map((line) =>
    [
      ...prefix,
      safeCsvCell(batch.createdAt),
      // Signed amounts stay numbers; only text is protected against spreadsheet formulas.
      ...columns.map(({ value, numeric }) => (numeric ? value(line) : safeCsvCell(value(line)))),
    ].join(",")
  );
  const names = [...header, ...columns.map(({ name }) => name)].join(",");
  return `\ufeff${[names, ...rows].join("\r\n")}\r\n`;
}

export const claimExportFileName = ({ number, createdAt }: ExpenseClaimExport) =>
  `corely-expense-claims-${String(number).padStart(4, "0")}-${createdAt.slice(0, 10)}.csv`;
