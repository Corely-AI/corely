import { ValidationError } from "@corely/kernel";
import { PDFDocument } from "pdf-lib";
import { SaxesParser } from "saxes";
import sharp from "sharp";
import {
  describeReceiptAttachment,
  MAX_INBOUND_ATTACHMENT_BYTES,
  matchesReceiptAttachment,
} from "../../../shared/inbound-email/receipt-attachment";

const invoiceXmlRoots = new Map([
  ["Invoice", "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"],
  ["CrossIndustryInvoice", "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"],
]);

export async function validateVendorBillOriginal(input: {
  filename: string;
  contentType: string;
  bytes: Buffer;
}) {
  if (!input.bytes.length || input.bytes.length > MAX_INBOUND_ATTACHMENT_BYTES) {
    throw new ValidationError(
      "The original must be between 1 byte and 10 MiB",
      undefined,
      "originalSize"
    );
  }
  if (/\.xml$/i.test(input.filename)) {
    validateInvoiceXml(input.bytes);
    return {
      filename: input.filename
        .replace(/\p{Cc}/gu, "")
        .trim()
        .slice(0, 255),
      contentType: "application/xml",
    };
  }
  const file = describeReceiptAttachment(
    { id: "upload", filename: input.filename, content_type: input.contentType },
    "invoice"
  );
  if (!file || !matchesReceiptAttachment(file.contentType, input.bytes)) {
    throw new ValidationError(
      "Upload a valid PDF, JPEG, PNG, UBL Invoice or CII XML file",
      undefined,
      "originalFormat"
    );
  }
  try {
    if (file.contentType === "application/pdf") {
      if (!input.bytes.subarray(-1024).toString("latin1").trimEnd().endsWith("%%EOF")) {
        throw new Error("Missing PDF trailer");
      }
      const pdf = await PDFDocument.load(input.bytes, {
        throwOnInvalidObject: true,
        updateMetadata: false,
      });
      if (!pdf.getPageCount()) {
        throw new Error("Empty PDF");
      }
    } else {
      // Force decoding instead of accepting readable metadata from a truncated image.
      await sharp(input.bytes, { failOn: "warning", limitInputPixels: 25_000_000 })
        .resize(1, 1, { fit: "fill", fastShrinkOnLoad: false })
        .toBuffer();
    }
  } catch {
    throw new ValidationError(
      "The PDF or image could not be read. Upload a complete original.",
      undefined,
      "originalUnreadable"
    );
  }
  return file;
}

function validateInvoiceXml(bytes: Buffer) {
  let matchesRoot = false;
  let hasRoot = false;
  const parser = new SaxesParser({ xmlns: true });
  parser.on("opentag", (tag) => {
    if (!hasRoot) {
      hasRoot = true;
      matchesRoot = invoiceXmlRoots.get(tag.local) === tag.uri;
    }
  });
  parser.on("doctype", () => {
    throw new Error("Document type declarations are unsupported");
  });
  parser.on("processinginstruction", () => {
    throw new Error("Processing instructions are unsupported");
  });
  try {
    parser.write(new TextDecoder("utf-8", { fatal: true }).decode(bytes)).close();
  } catch {
    throw new ValidationError(
      "Upload a well-formed UTF-8 invoice XML file",
      undefined,
      "originalXml"
    );
  }
  if (!matchesRoot) {
    throw new ValidationError(
      "Only UBL Invoice and CII XML files are supported",
      undefined,
      "originalXmlFormat"
    );
  }
}
