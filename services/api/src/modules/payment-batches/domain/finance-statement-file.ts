import {
  FinanceStatementRowSchema,
  MAX_FINANCE_STATEMENT_BYTES,
  MAX_FINANCE_STATEMENT_ROWS,
  currencyMinorUnitDigits,
  type FinanceStatementMapping,
  type FinanceStatementRow,
} from "@corely/contracts";

const delimiters = { COMMA: ",", TAB: "\t", SEMICOLON: ";" } as const;
const currencyIntl = Intl as typeof Intl & { supportedValuesOf?: (key: "currency") => string[] };
const currencies = new Set(currencyIntl.supportedValuesOf?.("currency") ?? []);

type RowIssue = "MALFORMED_ROW" | "UNSUPPORTED_CURRENCY" | "DUPLICATE_ID";
type ParsedRow = { line: number; row: FinanceStatementRow } | { line: number; issue: RowIssue };
export const normalizeStatementId = (id: string) => id.normalize("NFKC").toUpperCase();
export type ParsedFinanceStatement =
  | { rows: ParsedRow[] }
  | { error: "FILE_TOO_LARGE" | "INVALID_FILE" | "TOO_MANY_ROWS" | "INVALID_HEADER" };

function splitRows(content: string, separator: string): string[][] | null {
  const records: string[][] = [];
  let record: string[] = [];
  let cell = "";
  let state: "START" | "UNQUOTED" | "QUOTED" | "CLOSED" = "START";
  const finishCell = () => {
    record.push(cell.trim());
    cell = "";
    state = "START";
  };
  const finishRecord = () => {
    finishCell();
    records.push(record);
    record = [];
  };

  for (let index = 0; index < content.length; index += 1) {
    const character = content[index];
    if (state === "QUOTED") {
      if (character !== '"') {
        cell += character;
      } else if (content[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        state = "CLOSED";
      }
      continue;
    }
    if (character === separator) {
      finishCell();
    } else if (character === "\n" || character === "\r") {
      finishRecord();
      if (character === "\r" && content[index + 1] === "\n") {
        index += 1;
      }
    } else if (state === "CLOSED" || (state === "UNQUOTED" && character === '"')) {
      return null;
    } else if (character === '"') {
      state = "QUOTED";
    } else {
      state = "UNQUOTED";
      cell += character;
    }
  }
  if (state === "QUOTED") {
    return null;
  }
  if (cell || record.length || state === "CLOSED") {
    finishRecord();
  }
  return records;
}

function dateValue(value: string, order: FinanceStatementMapping["dateOrder"]) {
  if (order === "ISO") {
    return value;
  }
  const parts = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!parts) {
    return "";
  }
  const [, first, second, year] = parts;
  const [month, day] = order === "DAY_FIRST" ? [second, first] : [first, second];
  return `${year}-${month}-${day}`;
}

function amountValue(value: string, mark: string, scale: number) {
  const parts = value.split(mark);
  if (parts.length > 2 || !/^[+-]?\d+$/.test(parts[0])) {
    return null;
  }
  const fraction = parts[1] ?? "";
  if (parts.length === 2 && (!/^\d+$/.test(fraction) || fraction.length > scale)) {
    return null;
  }
  const whole = parts[0].replace(/^[+-]/, "");
  const minor = Number(whole + fraction.padEnd(scale, "0"));
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}

export function parseFinanceStatement(
  content: string,
  mapping: FinanceStatementMapping
): ParsedFinanceStatement {
  if (Buffer.byteLength(content, "utf8") > MAX_FINANCE_STATEMENT_BYTES) {
    return { error: "FILE_TOO_LARGE" };
  }
  if (content.includes("\u0000") || content.includes("\uFFFD")) {
    return { error: "INVALID_FILE" };
  }
  const records = splitRows(content.replace(/^\uFEFF/, ""), delimiters[mapping.delimiter]);
  if (!records || records.length < 2) {
    return { error: "INVALID_FILE" };
  }
  if (records.length > MAX_FINANCE_STATEMENT_ROWS + 1) {
    return { error: "TOO_MANY_ROWS" };
  }
  const [header, ...data] = records;
  const names = header.map((name) => name.toUpperCase());
  const { columns, debitValue, creditValue, dateOrder, decimalMark } = mapping;
  const index = (name: string) => names.indexOf(name.toUpperCase());
  if (
    new Set(names).size !== names.length ||
    Object.values(columns).some((name) => index(name) === -1)
  ) {
    return { error: "INVALID_HEADER" };
  }
  const ids = new Map<string, number>();
  const externalIdIndex = index(columns.externalId);
  for (const cells of data) {
    const id = cells[externalIdIndex] && normalizeStatementId(cells[externalIdIndex]);
    if (id) {
      ids.set(id, (ids.get(id) ?? 0) + 1);
    }
  }
  const rows = data.map<ParsedRow>((cells, offset) => {
    const line = offset + 2;
    if (cells.length !== header.length) {
      return { line, issue: "MALFORMED_ROW" };
    }
    const externalId = cells[externalIdIndex];
    if ((ids.get(normalizeStatementId(externalId)) ?? 0) > 1) {
      return { line, issue: "DUPLICATE_ID" };
    }
    const currency = cells[index(columns.currency)].toUpperCase();
    if (!currencies.has(currency)) {
      return { line, issue: "UNSUPPORTED_CURRENCY" };
    }
    const scale = currencyMinorUnitDigits(currency);
    const direction = cells[index(columns.direction)].toUpperCase();
    const parsed = FinanceStatementRowSchema.safeParse({
      externalId,
      currency,
      scale,
      direction:
        direction === debitValue.toUpperCase()
          ? "DEBIT"
          : direction === creditValue.toUpperCase()
            ? "CREDIT"
            : null,
      date: dateValue(cells[index(columns.date)], dateOrder),
      amountMinor: amountValue(cells[index(columns.amount)], decimalMark, scale),
      reference: cells[index(columns.reference)],
    });
    if (!parsed.success || /[\r\n]/.test(externalId + parsed.data.reference)) {
      return { line, issue: "MALFORMED_ROW" };
    }
    return { line, row: parsed.data };
  });
  return { rows };
}
