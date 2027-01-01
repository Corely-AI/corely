import { describe, expect, it } from "vitest";
import type { FinanceStatementMapping, FinanceStatementRow } from "@corely/contracts";
import { parseFinanceStatement } from "./finance-statement-file";
import { matchFinanceStatement, type StatementTarget } from "./finance-statement-match";

const bank: FinanceStatementMapping = {
  delimiter: "COMMA",
  dateOrder: "ISO",
  decimalMark: ".",
  debitValue: "D",
  creditValue: "C",
  columns: {
    externalId: "ID",
    date: "Date",
    currency: "CCY",
    direction: "Dir",
    amount: "Amount",
    reference: "Ref",
  },
};

const supplier: FinanceStatementMapping = {
  delimiter: "TAB",
  dateOrder: "DAY_FIRST",
  decimalMark: ",",
  debitValue: "Outgoing",
  creditValue: "Incoming",
  columns: {
    externalId: "Entry",
    date: "Value date",
    currency: "Code",
    direction: "Kind",
    amount: "Value",
    reference: "Note",
  },
};

const row: FinanceStatementRow = {
  externalId: "charge-a",
  date: "2026-02-28",
  currency: "EUR",
  direction: "DEBIT",
  amountMinor: 1250,
  scale: 2,
  reference: "SYN-123",
};

const bill: StatementTarget = {
  source: { kind: "BILL", id: "bill-a" },
  revision: "a",
  currency: "EUR",
  scale: 2,
  availableMinor: 2500,
  payee: "Synthetic supplier",
  reference: "SYN-123",
  aliases: [],
  canRecord: true,
  recorded: [],
};

describe("workspace statement files", () => {
  it("reads only mapped bank fields, including a quoted column and debit with a negative sign", () => {
    const text =
      '\uFEFFID,Date,CCY,Dir,Amount,Ref,Ignored\r\ncharge-a,2026-02-28,eur,D,-12.50,SYN-123,"unrelated, private �"\r\n';
    expect(parseFinanceStatement(text, bank)).toEqual({ rows: [{ line: 2, row }] });
  });

  it("takes direction from the independent supplier mapping and keeps partial credit at its currency scale", () => {
    const text =
      "Entry\tValue date\tCode\tKind\tValue\tNote\ncredit-b\t28/02/2026\tEUR\tIncoming\t+12,50\tSYN-123";
    expect(parseFinanceStatement(text, supplier)).toEqual({
      rows: [{ line: 2, row: { ...row, externalId: "credit-b", direction: "CREDIT" } }],
    });
    expect(matchFinanceStatement({ ...row, direction: "CREDIT" }, "SUPPLIER", [bill]).status).toBe(
      "PARTIAL"
    );
    expect(matchFinanceStatement(row, "SUPPLIER", [bill]).status).toBe("UNSUPPORTED_DIRECTION");
    expect(
      matchFinanceStatement(
        { ...row, direction: "CREDIT", reference: "   credit    order   " },
        "SUPPLIER",
        [{ ...bill, aliases: ["Credit order"] }]
      ).status
    ).toBe("PARTIAL");
  });

  it("reports all duplicated IDs, malformed dates and unsupported currencies", () => {
    const text = [
      "ID,Date,CCY,Dir,Amount,Ref",
      "same,2026-02-28,EUR,D,12.50,X",
      "SAME,2026-02-28,EUR,D,12.50,X",
      "other,2026-02-30,EUR,D,12.50,X",
      "other-2,2026-02-28,ZZZ,D,12.50,X",
      "other-3,2026-02-28,JPY,D,12.50,X",
    ].join("\n");
    expect(parseFinanceStatement(text, bank)).toEqual({
      rows: [
        { line: 2, issue: "DUPLICATE_ID" },
        { line: 3, issue: "DUPLICATE_ID" },
        { line: 4, issue: "MALFORMED_ROW" },
        { line: 5, issue: "UNSUPPORTED_CURRENCY" },
        { line: 6, issue: "MALFORMED_ROW" },
      ],
    });
    expect(parseFinanceStatement("Other,Header\n1,2", bank)).toEqual({ error: "INVALID_HEADER" });
    expect(parseFinanceStatement('ID,Date,CCY,Dir,Amount,Ref\none,,,,,"', bank)).toEqual({
      error: "INVALID_FILE",
    });
  });

  it("keeps amount collisions for a human and will not confirm mismatched currencies or amounts", () => {
    const second = { ...bill, source: { ...bill.source, id: "bill-b" }, reference: "SYN-456" };
    expect(
      matchFinanceStatement({ ...row, reference: "", amountMinor: 2500 }, "BANK", [bill, second])
    ).toMatchObject({
      status: "AMBIGUOUS",
      candidates: [{ canRecord: true }, { canRecord: true }],
    });
    expect(matchFinanceStatement({ ...row, currency: "USD" }, "BANK", [bill])).toMatchObject({
      status: "MISMATCH",
      candidates: [{ canRecord: false }],
    });
    expect(matchFinanceStatement({ ...row, amountMinor: 5000 }, "BANK", [bill])).toMatchObject({
      status: "MISMATCH",
      candidates: [{ canRecord: false }],
    });
    expect(matchFinanceStatement({ ...row, reference: "FEE" }, "BANK", [bill]).status).toBe(
      "UNMATCHED"
    );
    expect(
      matchFinanceStatement(row, "BANK", [
        { ...bill, recorded: [{ date: row.date, amountMinor: row.amountMinor }] },
      ])
    ).toMatchObject({ status: "POSSIBLE_DUPLICATE", candidates: [{ canRecord: false }] });
  });
});
