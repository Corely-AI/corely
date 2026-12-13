import { localDateSchema, type VendorBillSuggestion } from "@corely/contracts";
import { SaxesParser } from "saxes";
import { validateVendorBillOriginal } from "./validate-vendor-bill-original";

type Field = VendorBillSuggestion["field"];
const ubl = "urn:oasis:names:specification:ubl:schema:xsd:";
const cii = "urn:un:unece:uncefact:data:standard:";
const basic = `${ubl}CommonBasicComponents-2`;
const reusable = `${cii}ReusableAggregateBusinessInformationEntity:100`;
const unqualified = `${cii}UnqualifiedDataType:100`;

const fields = [
  ["Invoice/ID", basic, "billNumber"],
  ["Invoice/IssueDate", basic, "billDate"],
  ["Invoice/DueDate", basic, "dueDate"],
  ["Invoice/DocumentCurrencyCode", basic, "currency"],
  [
    "Invoice/AccountingSupplierParty/Party/PartyLegalEntity/RegistrationName",
    basic,
    "supplierName",
  ],
  ["Invoice/LegalMonetaryTotal/PayableAmount", basic, "reportedTotal"],
  ["CrossIndustryInvoice/ExchangedDocument/ID", reusable, "billNumber"],
  ["CrossIndustryInvoice/ExchangedDocument/IssueDateTime/DateTimeString", unqualified, "billDate"],
  [
    "CrossIndustryInvoice/SupplyChainTradeTransaction/ApplicableHeaderTradeAgreement/SellerTradeParty/Name",
    reusable,
    "supplierName",
  ],
  [
    "CrossIndustryInvoice/SupplyChainTradeTransaction/ApplicableHeaderTradeSettlement/InvoiceCurrencyCode",
    reusable,
    "currency",
  ],
  [
    "CrossIndustryInvoice/SupplyChainTradeTransaction/ApplicableHeaderTradeSettlement/SpecifiedTradePaymentTerms/DueDateDateTime/DateTimeString",
    unqualified,
    "dueDate",
  ],
  [
    "CrossIndustryInvoice/SupplyChainTradeTransaction/ApplicableHeaderTradeSettlement/SpecifiedTradeSettlementHeaderMonetarySummation/DuePayableAmount",
    reusable,
    "reportedTotal",
  ],
] as const satisfies readonly (readonly [string, string, Field])[];

export function normalizeBillSuggestion(field: Field, value: string) {
  const cleaned = value.trim();
  if (!cleaned || cleaned.length > 240 || /\p{Cc}/u.test(cleaned)) {
    return null;
  }
  if (field === "billDate" || field === "dueDate") {
    const date = localDateSchema.safeParse(cleaned);
    return date.success ? date.data : null;
  }
  if (field === "currency") {
    return /^[A-Z]{3}$/.test(cleaned) ? cleaned : null;
  }
  if (field === "reportedTotal") {
    return /^[\d.,'\u00a0\u202f ]{1,40}$/u.test(cleaned) && /\d/.test(cleaned) ? cleaned : null;
  }
  return cleaned;
}

export async function extractVendorBillXml(bytes: Buffer): Promise<VendorBillSuggestion[]> {
  await validateVendorBillOriginal({
    filename: "invoice.xml",
    contentType: "application/xml",
    bytes,
  });
  const suggestions = new Map<Field, VendorBillSuggestion>();
  const path: string[] = [];
  const parser = new SaxesParser({ xmlns: true });
  let reading: { field: Field; evidence: string; text: string; depth: number } | null = null;
  parser.on("opentag", (tag) => {
    path.push(tag.local);
    if (path.length > 8) {
      return;
    }
    const evidence = path.join("/");
    const entry = fields.find(
      ([target, namespace]) => target === evidence && namespace === tag.uri
    );
    if (entry) {
      reading = { field: entry[2], evidence, text: "", depth: path.length };
    }
  });
  const text = (value: string) => {
    if (reading?.depth === path.length && reading.text.length <= 240) {
      reading.text += value.slice(0, 241);
    }
  };
  parser.on("text", text);
  parser.on("cdata", text);
  parser.on("closetag", () => {
    if (reading?.depth === path.length) {
      const { field, evidence } = reading;
      const value = normalizeBillSuggestion(
        field,
        reading.text
          .trim()
          .replace(/^(\d{4})(\d{2})(\d{2})$/, (match, year, month, day) =>
            field === "billDate" || field === "dueDate" ? `${year}-${month}-${day}` : match
          )
      );
      const previous = suggestions.get(field);
      if (value) {
        suggestions.set(
          field,
          previous
            ? { ...previous, uncertain: previous.uncertain || previous.value !== value }
            : { field, value, evidence, uncertain: false }
        );
      }
      reading = null;
    }
    path.pop();
  });
  parser.write(bytes.toString("utf8")).close();
  return [...suggestions.values()];
}
