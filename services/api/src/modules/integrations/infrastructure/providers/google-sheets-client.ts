import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { WorkbookIdSchema } from "@corely/contracts";

const base = "https://sheets.googleapis.com/v4/spreadsheets";
const sheetProperties = "properties(sheetId,title,sheetType,gridProperties)";
const workbookProperties = "spreadsheetId,properties(title)";
const tab = z.object({
  sheetId: z.number().int().nonnegative(),
  title: z.string(),
  sheetType: z.string().optional(),
  gridProperties: z
    .object({ rowCount: z.number().int(), columnCount: z.number().int() })
    .optional(),
});
const dimensions = z.object({
  sheetId: z.number().int().optional(),
  startRowIndex: z.number().int().optional(),
  endRowIndex: z.number().int().optional(),
  startColumnIndex: z.number().int().optional(),
  endColumnIndex: z.number().int().optional(),
});
const scalar = z.object({
  numberValue: z.number().optional(),
  stringValue: z.string().optional(),
  boolValue: z.boolean().optional(),
  formulaValue: z.string().optional(),
});
const cell = z.object({ userEnteredValue: scalar.optional(), effectiveValue: scalar.optional() });
const metadata = z.object({
  metadataId: z.number().int().positive(),
  metadataValue: z.string().optional(),
  metadataKey: z.string(),
  location: z.object({
    dimensionRange: z
      .object({
        sheetId: z.number().int(),
        dimension: z.string(),
        startIndex: z.number().int(),
      })
      .optional(),
  }),
});
const sheet = z.object({
  properties: tab,
  data: z
    .array(
      z.object({
        startRow: z.number().int().default(0),
        startColumn: z.number().int().default(0),
        rowData: z.array(z.object({ values: z.array(cell).optional() })).default([]),
      })
    )
    .default([]),
  developerMetadata: z.array(metadata).default([]),
  protectedRanges: z.array(z.object({ range: dimensions.optional() })).default([]),
});
const spreadsheet = z.object({
  spreadsheetId: WorkbookIdSchema,
  properties: z.object({ title: z.string() }),
  sheets: z.array(sheet),
});
const metadataKey = "corely.sheet.register.v1";
export class SheetFailure extends Error {
  constructor(
    readonly code:
      | "reconnect"
      | "workbook-unavailable"
      | "provider-unavailable"
      | "configuration"
      | "protected"
      | "conflict"
  ) {
    super(code);
  }
}

export type SheetGrid = {
  workbook: string;
  tab: string;
  columnCount: number;
  rowCount: number;
  rows: Map<number, Map<number, z.infer<typeof cell>>>;
  markers: Array<{ marker: string; row: number; metadataId: number }>;
  protected: Array<z.infer<typeof dimensions>>;
};
export type SheetWriteCell = { column: number; value: string | number | boolean; date?: boolean };

@Injectable()
export class GoogleSheetsClient {
  async inspect(token: string, id: string) {
    const data = await this.request(
      token,
      id,
      `?fields=${encodeURIComponent(`${workbookProperties},sheets(${sheetProperties})`)}`
    );
    const value = spreadsheet.parse(data);
    return {
      id: value.spreadsheetId,
      title: value.properties.title,
      tabs: value.sheets
        .filter(({ properties }) => properties.sheetType === "GRID")
        .map(({ properties }) => ({ id: properties.sheetId, name: properties.title })),
    };
  }

  async grid(token: string, id: string, tabId: number): Promise<SheetGrid> {
    const mask = `${workbookProperties},sheets(${sheetProperties},data(startRow,startColumn,rowData(values(userEnteredValue,effectiveValue))),protectedRanges(range),developerMetadata)`;
    const data = await this.request(
      token,
      id,
      `:getByDataFilter?fields=${encodeURIComponent(mask)}`,
      {
        dataFilters: [{ gridRange: { sheetId: tabId } }],
      }
    );
    const parsed = spreadsheet.parse(data);
    const selected = parsed.sheets.find(({ properties }) => properties.sheetId === tabId);
    if (!selected?.properties.gridProperties || selected.properties.sheetType !== "GRID") {
      throw new SheetFailure("configuration");
    }
    const rows: SheetGrid["rows"] = new Map();
    for (const block of selected.data) {
      block.rowData.forEach(({ values }, i) => {
        if (
          values?.some(({ userEnteredValue, effectiveValue }) => userEnteredValue || effectiveValue)
        ) {
          const number = block.startRow + i;
          const row = rows.get(number) ?? new Map();
          values.forEach((value, index) => row.set(block.startColumn + index, value));
          rows.set(number, row);
        }
      });
    }
    return {
      workbook: parsed.properties.title,
      tab: selected.properties.title,
      columnCount: selected.properties.gridProperties.columnCount,
      rowCount: selected.properties.gridProperties.rowCount,
      rows,
      markers: selected.developerMetadata.flatMap((entry) => {
        const position = entry.location.dimensionRange;
        return entry.metadataKey === metadataKey &&
          entry.metadataValue &&
          position?.sheetId === tabId &&
          position.dimension === "ROWS"
          ? [
              {
                marker: entry.metadataValue,
                row: position.startIndex,
                metadataId: entry.metadataId,
              },
            ]
          : [];
      }),
      protected: selected.protectedRanges.map(({ range }) => range ?? {}),
    };
  }

  async write(
    token: string,
    target: { workbookId: string; tabId: number },
    choice: {
      row: number;
      marker: string;
      metadataId: number;
      insert: SheetWriteCell[] | null;
      rowCount: number;
    }
  ) {
    const { row } = choice;
    const { workbookId, tabId } = target;
    const location = { sheetId: tabId, dimension: "ROWS", startIndex: row, endIndex: row + 1 };
    const position = { sheetId: tabId, rowIndex: row };
    const requests: object[] = [];
    if (choice.insert) {
      requests.push(
        row === choice.rowCount
          ? { appendDimension: { sheetId: tabId, dimension: "ROWS", length: 1 } }
          : { insertDimension: { range: location, inheritFromBefore: false } }
      );
      for (const cell of choice.insert) {
        const userEnteredValue =
          typeof cell.value === "number"
            ? { numberValue: cell.value }
            : typeof cell.value === "boolean"
              ? { boolValue: cell.value }
              : { stringValue: cell.value };
        const value = {
          userEnteredValue,
          ...(cell.date
            ? { userEnteredFormat: { numberFormat: { type: "DATE", pattern: "yyyy-mm-dd" } } }
            : {}),
        };
        requests.push({
          updateCells: {
            start: { ...position, columnIndex: cell.column },
            rows: [{ values: [value] }],
            fields: cell.date
              ? "userEnteredValue,userEnteredFormat.numberFormat"
              : "userEnteredValue",
          },
        });
      }
    }
    requests.push({
      createDeveloperMetadata: {
        developerMetadata: {
          metadataId: choice.metadataId,
          metadataKey,
          metadataValue: choice.marker,
          visibility: "PROJECT",
          location: { dimensionRange: location },
        },
      },
    });
    await this.request(token, workbookId, ":batchUpdate", { requests });
  }

  private async request(
    token: string,
    id: string,
    path: string,
    payload?: object
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(`${base}/${encodeURIComponent(id)}${path}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          ...(payload ? { "Content-Type": "application/json" } : {}),
        },
        ...(payload ? { method: "POST", body: JSON.stringify(payload) } : {}),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new SheetFailure("provider-unavailable");
    }
    if (!response.ok) {
      if (response.status === 401) throw new SheetFailure("reconnect");
      if (response.status === 403 || response.status === 404)
        throw new SheetFailure("workbook-unavailable");
      if (response.status === 400 || response.status === 409) throw new SheetFailure("conflict");
      throw new SheetFailure("provider-unavailable");
    }
    return response.json();
  }
}
