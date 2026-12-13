import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { validateVendorBillOriginal } from "./validate-vendor-bill-original";

describe("validate supplier invoice originals", () => {
  it("accepts a complete PDF and rejects a truncated copy", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const bytes = Buffer.from(await pdf.save());
    const file = { filename: "invoice.pdf", contentType: "application/pdf", bytes };

    await expect(validateVendorBillOriginal(file)).resolves.toMatchObject({
      contentType: file.contentType,
    });
    await expect(
      validateVendorBillOriginal({ ...file, bytes: bytes.subarray(0, -20) })
    ).rejects.toThrow("Upload a complete original");
  });

  it.each(["jpeg", "png"] as const)(
    "decodes a complete %s and rejects truncation",
    async (format) => {
      const bytes = await sharp({
        create: { width: 16, height: 16, channels: 3, background: "white" },
      })
        .toFormat(format)
        .toBuffer();
      const file = { filename: `invoice.${format}`, contentType: `image/${format}`, bytes };

      await expect(validateVendorBillOriginal(file)).resolves.toMatchObject({
        contentType: file.contentType,
      });
      await expect(
        validateVendorBillOriginal({ ...file, bytes: bytes.subarray(0, -20) })
      ).rejects.toThrow("Upload a complete original");
    }
  );
});
