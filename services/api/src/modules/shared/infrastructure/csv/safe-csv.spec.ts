import { describe, expect, it } from "vitest";
import { safeCsvCell, serializeSafeCsv } from "./safe-csv";
describe("tabular artifact CSV serialization", () => {
  it("quotes delimiters and newlines and neutralizes spreadsheet formulas after whitespace", () => {
    expect(safeCsvCell('a,"b"\nc')).toBe('"a,""b""\nc"');
    for (const input of ["=SUM(A1)", "+1+2", "-cmd", "@name", " \t=1"]) {
      expect(safeCsvCell(input)).toBe("\"'" + input + '"');
    }
    expect(
      serializeSafeCsv([
        ["Name", "Note"],
        ["Müller", "Text"],
      ])
    ).toBe('\ufeff"Name","Note"\r\n"Müller","Text"');
  });
});
