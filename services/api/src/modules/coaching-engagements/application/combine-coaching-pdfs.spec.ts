import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { combineCoachingPdfs } from "./combine-coaching-pdfs";

async function source(label: string) {
  const document = await PDFDocument.create();
  document.addPage().drawText(label);
  return document.save();
}

describe("coaching document PDF", () => {
  it("copies four client documents and preserves the exact sealed agreement as the only attachment", async () => {
    const original = await source("Original signed agreement");
    const invoice = await PDFDocument.load(await source("Invoice"));
    await invoice.attach(await source("Restricted staff evidence"), "private-evidence.pdf");
    const bundled = await PDFDocument.load(
      await combineCoachingPdfs([
        { kind: "invoice", bytes: await invoice.save() },
        { kind: "agreement", bytes: original },
        { kind: "preparation", bytes: await source("Preparation answers") },
        { kind: "debrief", bytes: await source("Debrief answers") },
      ])
    );
    expect(bundled.getPageCount()).toBe(4);
    const catalogNames = bundled.catalog.lookup(PDFName.of("Names"), PDFDict);
    const embeddedFiles = catalogNames.lookup(PDFName.of("EmbeddedFiles"), PDFDict);
    const names = embeddedFiles.lookup(PDFName.of("Names"), PDFArray);
    expect(names.size()).toBe(2);
    const fileSpec = names.lookup(1, PDFDict);
    const embedded = fileSpec
      .lookup(PDFName.of("EF"), PDFDict)
      .lookup(PDFName.of("F"), PDFRawStream);
    expect(Buffer.from(decodePDFRawStream(embedded).decode())).toEqual(Buffer.from(original));
  });
});
