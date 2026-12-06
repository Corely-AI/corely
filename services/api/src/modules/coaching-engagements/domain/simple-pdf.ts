const escapePdfText = (value: string) =>
  value.replace(/[^\x20-\x7E]|[\\()]/gu, (character) => {
    const code = character.codePointAt(0) ?? 0;
    if (code >= 160 && code <= 255) {
      return "\\" + code.toString(8).padStart(3, "0");
    }
    return /^[\\()]$/.test(character) ? "\\" + character : "?";
  });

const linesPerPage = 40;
// Courier at 12 pt uses 7.2 pt per glyph; 70 columns fit the 516 pt content width.
const rowsFor = (line: string) =>
  line
    .split(/\r\n|[\r\n\u2028\u2029]/)
    .flatMap((row) => row.replace(/\t/g, "    ").match(/.{1,70}/gu) ?? [""]);

export const buildSimplePdf = (lines: string[]): Buffer => {
  const pageHeight = 792;
  const rows = lines.flatMap(rowsFor);
  const pageCount = Math.max(1, Math.ceil(rows.length / linesPerPage));
  const pageIds = Array.from({ length: pageCount }, (_, index) => 4 + index * 2);
  const objects = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
    `2 0 obj << /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageCount} >> endobj`,
    "3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >> endobj",
  ];
  for (const [index, pageId] of pageIds.entries()) {
    const pageRows = rows.slice(index * linesPerPage, (index + 1) * linesPerPage);
    const commands = pageRows
      .map((row, line) => `1 0 0 1 48 ${pageHeight - 56 - line * 16} Tm (${escapePdfText(row)}) Tj`)
      .join("\n");
    const content = `BT\n/F1 12 Tf\n${commands}\nET`;
    const streamId = pageId + 1;
    objects.push(
      `${pageId} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${streamId} 0 R >> endobj`,
      `${streamId} 0 obj << /Length ${Buffer.byteLength(content)} >> stream\n${content}\nendstream endobj`
    );
  }

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];

  for (const object of objects) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += `${object}\n`;
  }

  const xrefOffset = Buffer.byteLength(pdf, "utf8");
  pdf += `xref
0 ${objects.length + 1}
0000000000 65535 f 
`;

  for (const offset of offsets) {
    pdf += `${offset.toString().padStart(10, "0")} 00000 n 
`;
  }

  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>
startxref
${xrefOffset}
%%EOF`;

  return Buffer.from(pdf, "utf8");
};
