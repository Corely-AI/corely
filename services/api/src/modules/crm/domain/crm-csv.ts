export const CRM_CSV_MAX_BYTES = 1024 * 1024;
export const CRM_CSV_MAX_ROWS = 1000;
export type CsvDelimiter = "," | ";" | "\t";
export type CsvTable = { headers: string[]; rows: string[][]; delimiter: CsvDelimiter };
export class CsvInputError extends Error {}

function readRows(text: string, delimiter: CsvDelimiter): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    field = "",
    quoted = false,
    closed = false;
  const cell = () => {
    if (field.length > 10_000) {
      throw new CsvInputError("A cell exceeds 10,000 characters");
    }
    row.push(field);
    field = "";
    closed = false;
    if (row.length > 50) {
      throw new CsvInputError("Use at most 50 columns");
    }
  };
  const end = () => {
    cell();
    if (row.some((value) => value.length > 0)) {
      rows.push(row);
    }
    row = [];
    if (rows.length > CRM_CSV_MAX_ROWS + 1) {
      throw new CsvInputError("Use at most 1,000 data rows");
    }
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
        closed = true;
      } else {
        field += char;
      }
    } else if (char === delimiter) {
      cell();
    } else if (char === "\r" || char === "\n") {
      if (char === "\r" && text[i + 1] === "\n") {
        i++;
      }
      end();
    } else if (char === '"') {
      if (field || closed) {
        throw new CsvInputError("Unexpected quote in an unquoted cell");
      }
      quoted = true;
    } else {
      if (closed) {
        throw new CsvInputError("Unexpected text after a closing quote");
      }
      field += char;
    }
  }
  if (quoted) {
    throw new CsvInputError("Unclosed quoted cell");
  }
  if (field || row.length || closed) {
    end();
  }
  return rows;
}
export function parseCrmCsv(bytes: Uint8Array, selected?: CsvDelimiter): CsvTable {
  if (!bytes.length || bytes.length > CRM_CSV_MAX_BYTES) {
    throw new CsvInputError("Use a nonempty CSV file of at most 1 MB");
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new CsvInputError("Save the CSV as UTF-8");
  }
  if (text.includes("\0")) {
    throw new CsvInputError("Binary or UTF-16 files are not supported; save as UTF-8");
  }
  const scores = new Map<CsvDelimiter, number>([
    [",", 0],
    [";", 0],
    ["\t", 0],
  ]);
  let quoted = false,
    hasHeader = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"' && quoted && text[i + 1] === '"') {
      i++;
      continue;
    }
    if (char === '"') {
      quoted = !quoted;
    }
    if (!quoted && (char === "\r" || char === "\n")) {
      if (hasHeader) {
        break;
      }
      continue;
    }
    if (char.trim()) {
      hasHeader = true;
    }
    if (!quoted && scores.has(char as CsvDelimiter)) {
      scores.set(char as CsvDelimiter, (scores.get(char as CsvDelimiter) ?? 0) + 1);
    }
  }
  const ranked = [...scores].sort((a, b) => b[1] - a[1]);
  if (!selected && ranked[0][1] > 0 && ranked[0][1] === ranked[1][1]) {
    throw new CsvInputError("Choose a delimiter explicitly");
  }
  const delimiter = selected ?? ranked[0][0];
  const result = { delimiter, rows: readRows(text, delimiter) };
  if (!result?.rows.length || result.rows.length < 2) {
    throw new CsvInputError("Include headers and at least one data row");
  }
  const headers = result.rows[0].map((value) => value.trim());
  if (headers.some((value) => value.length > 200)) {
    throw new CsvInputError("Use column headers of at most 200 characters");
  }
  if (
    headers.some((value) => !value) ||
    new Set(headers.map((h) => h.toLowerCase())).size !== headers.length
  ) {
    throw new CsvInputError("Use unique, nonempty column headers");
  }
  return { headers, rows: result.rows.slice(1), delimiter: result.delimiter };
}
