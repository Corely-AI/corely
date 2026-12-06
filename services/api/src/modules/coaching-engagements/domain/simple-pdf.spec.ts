import { PDFDocument } from "pdf-lib";
import { expect, it } from "vitest";
import { buildSimplePdf } from "./simple-pdf";

it("wraps wide answers and preserves questionnaire rows beyond the first page", async () => {
  const lines = ["W".repeat(90), ...Array.from({ length: 42 }, (_, index) => `Answer ${index}`)];
  const bytes = buildSimplePdf([...lines, "Schluss (Grüße)"]);
  const pdf = await PDFDocument.load(bytes);
  const encoded = bytes.toString("ascii");
  expect(pdf.getPageCount()).toBe(2);
  expect(encoded).toContain(`(${"W".repeat(70)}) Tj`);
  expect(encoded).toContain(`(${"W".repeat(20)}) Tj`);
  expect(encoded).toContain("(Answer 41) Tj");
  expect(encoded).toContain("(Schluss \\(Gr\\374\\337e\\)) Tj");
});
