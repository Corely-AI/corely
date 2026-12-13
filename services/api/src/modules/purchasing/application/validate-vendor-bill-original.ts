import { ValidationError } from "@corely/kernel";
import { SaxesParser } from "saxes";
import {
  describeReceiptAttachment,
  MAX_INBOUND_ATTACHMENT_BYTES,
  matchesReceiptAttachment,
} from "../../../shared/inbound-email/receipt-attachment";

const invoiceXmlRoots = new Map([
  ["Invoice", "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"],
  ["CrossIndustryInvoice", "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"],
]);

export function validateVendorBillOriginal(input: {
  filename: string;
  contentType: string;
  bytes: Buffer;
}) {
  if (!input.bytes.length || input.bytes.length > MAX_INBOUND_ATTACHMENT_BYTES) {
    throw new ValidationError("The original must be between 1 byte and 10 MiB");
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
    throw new ValidationError("Upload a valid PDF, JPEG, PNG, UBL Invoice or CII XML file");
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
    throw new ValidationError("Upload a well-formed UTF-8 invoice XML file");
  }
  if (!matchesRoot) {
    throw new ValidationError("Only UBL Invoice and CII XML files are supported");
  }
}
