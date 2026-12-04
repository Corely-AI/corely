import { describe, expect, it } from "vitest";
import { parseCrmCsv, CRM_CSV_MAX_BYTES } from "./crm-csv";
const csv = (text: string) => new TextEncoder().encode(text);
describe("bounded CRM CSV parsing", () => {
  it("detects UTF-8 BOM and semicolons and preserves quoted delimiters, newlines and formulas as literal text", () => {
    const table = parseCrmCsv(
      csv('\ufeffName;Notes\r\n"Müller";"Line 1\nLine 2; ""quoted"""\r\nNguyễn;=SUM(A1)')
    );
    expect(table.delimiter).toBe(";");
    expect(table.headers).toEqual(["Name", "Notes"]);
    expect(table.rows).toEqual([
      ["Müller", 'Line 1\nLine 2; "quoted"'],
      ["Nguyễn", "=SUM(A1)"],
    ]);
  });
  it("supports tabs, empty cells and CRLF without silently coercing values", () => {
    expect(parseCrmCsv(csv("Name\tPhone\r\nAnne\t001234567\r\nBob\t")).rows).toEqual([
      ["Anne", "001234567"],
      ["Bob", ""],
    ]);
  });
  it("rejects malformed, binary, ambiguous headers and bounded size/row/column violations", () => {
    for (const text of [
      'Name\n"unterminated',
      'Name\n"a"text',
      "Name,NAME\na,b",
      ",Phone\na,b",
      "Name\n",
      "Name\na\0b",
      "Name\n" + Array(1001).fill("a").join("\n"),
      Array(51).fill("Name").join(",") + "\nvalue",
      "Name\n" + "x".repeat(10_001),
    ]) {
      expect(() => parseCrmCsv(csv(text))).toThrow();
    }
    expect(() => parseCrmCsv(new Uint8Array([0xff, 0xfe, 0x41]))).toThrow("UTF-8");
    expect(() => parseCrmCsv(new Uint8Array(CRM_CSV_MAX_BYTES + 1))).toThrow("1 MB");
  });
});
