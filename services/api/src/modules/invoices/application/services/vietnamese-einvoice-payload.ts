import { createHash } from "node:crypto";
import { SaxesParser } from "saxes";
import {
  VIETNAMESE_VAT_RULE_VERSION,
  VietnameseVatSnapshotSchema,
  type VietnameseEInvoiceReviewInput,
  type VietnameseEInvoiceSettingsInput,
} from "@corely/contracts";
import { ValidationError } from "@corely/kernel";
import type { InvoiceAggregate } from "../../domain/invoice.aggregate";
import { vietnameseDongWords } from "../../domain/vietnamese-dong-words";
import type { VietnameseEInvoiceProviderInput } from "../ports/vietnamese-einvoice-provider.port";
import type { VietnameseEInvoiceRecord } from "../ports/vietnamese-einvoice-records.port";

export const sha256 = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");

const vietnameseTaxCode = /^[0-9]{10}(?:-[0-9]{3})?$/;
const vietnameseDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function eInvoiceFingerprint(
  invoice: InvoiceAggregate,
  settings: VietnameseEInvoiceSettingsInput | null
) {
  return sha256(
    JSON.stringify([invoice.id, invoice.revision, invoice.taxSnapshot, settings?.series ?? null])
  );
}

export function isVietnameseEInvoiceIssueDate(date: string, now: Date) {
  return date === vietnameseDate.format(now);
}

export function assertVietnameseEInvoiceTiming(date: string, now: Date) {
  if (!isVietnameseEInvoiceIssueDate(date, now)) {
    throw new ValidationError("Submit the reviewed invoice on its Vietnam local issue date.");
  }
}

export function buildVietnameseEInvoicePayload(
  invoice: InvoiceAggregate,
  sellerTaxCode: string,
  series: string,
  review: Pick<VietnameseEInvoiceReviewInput, "paymentMethod" | "replacement">,
  source: VietnameseEInvoiceRecord | null
): VietnameseEInvoiceProviderInput {
  const tax = invoice.taxSnapshot;
  const vat = VietnameseVatSnapshotSchema.safeParse(tax?.vietnamVat);
  if (
    invoice.currency !== "VND" ||
    !invoice.issuedAt ||
    !invoice.number ||
    !invoice.invoiceDate ||
    series.slice(2, 4) !== invoice.invoiceDate.slice(2, 4) ||
    invoice.status === "CANCELED" ||
    !vat.success ||
    vat.data.legalEntityId !== invoice.legalEntityId ||
    vat.data.ruleVersion !== VIETNAMESE_VAT_RULE_VERSION ||
    vat.data.taxDate !== invoice.invoiceDate ||
    !tax ||
    invoice.totals.discountCents ||
    invoice.totals.subtotalCents !== tax.subtotalAmountCents ||
    invoice.totals.taxCents !== tax.taxTotalAmountCents ||
    invoice.totals.totalCents !== tax.totalAmountCents
  ) {
    throw new ValidationError(
      "Issue a qualifying domestic VND invoice with its reviewed VAT snapshot first."
    );
  }

  const seller = invoice.issuerSnapshot;
  const sellerAddress = [seller?.address?.line1, seller?.address?.line2, seller?.address?.city]
    .filter(Boolean)
    .join(", ");
  const buyerAddress = [invoice.billToAddressLine1, invoice.billToAddressLine2, invoice.billToCity]
    .filter(Boolean)
    .join(", ");
  if (
    !seller?.name?.trim() ||
    !seller?.address?.line1?.trim() ||
    seller.address.country !== "VN" ||
    (seller.taxId ?? seller.vatId) !== sellerTaxCode ||
    !vietnameseTaxCode.test(sellerTaxCode) ||
    !invoice.billToName?.trim() ||
    !invoice.billToAddressLine1?.trim() ||
    invoice.billToCountry !== "VN" ||
    !invoice.billToVatId ||
    !vietnameseTaxCode.test(invoice.billToVatId)
  ) {
    throw new ValidationError(
      "The seller and business buyer require reviewed Vietnamese tax codes, names and addresses."
    );
  }

  const taxLines = new Map(tax.lines.map((line) => [line.lineId, line]));
  const lines = invoice.lineItems.map((line) => {
    const locked = taxLines.get(line.id);
    if (
      !locked ||
      !locked.vietnamVatClassificationId ||
      locked.vietnamVatClassificationId !== line.vietnamVatClassificationId ||
      !line.description.trim() ||
      !Number.isSafeInteger(line.unitPriceCents) ||
      !Number.isSafeInteger(locked.netAmountCents) ||
      !Number.isSafeInteger(locked.taxAmountCents) ||
      line.unitPriceCents < 0 ||
      locked.netAmountCents < 0 ||
      locked.taxAmountCents < 0 ||
      line.qty <= 0 ||
      !Number.isFinite(line.qty) ||
      Number(line.qty.toFixed(6)) !== line.qty ||
      !(
        (locked.kind === "STANDARD" && locked.rateBps === 1000) ||
        (locked.kind === "REDUCED" && locked.rateBps === 800) ||
        (locked.kind === "EXEMPT" && locked.rateBps === 0)
      )
    ) {
      throw new ValidationError(
        "An invoice line is outside the approved VND pilot VAT calculation."
      );
    }
    return {
      description: line.description,
      quantity: line.qty,
      unitPrice: line.unitPriceCents,
      net: locked.netAmountCents,
      tax: locked.taxAmountCents,
      kind: locked.kind,
      rateBps: locked.rateBps,
    };
  });
  if (!lines.length || taxLines.size !== lines.length) {
    throw new ValidationError("The reviewed VAT snapshot must cover all invoice lines.");
  }
  const amounts = [tax.subtotalAmountCents, tax.taxTotalAmountCents, tax.totalAmountCents];
  const invoiceNet = lines.reduce((sum, line) => sum + BigInt(line.net), 0n);
  const invoiceTax = lines.reduce((sum, line) => sum + BigInt(line.tax), 0n);
  if (
    amounts.some((amount) => !Number.isSafeInteger(amount) || amount < 0) ||
    invoiceNet !== BigInt(tax.subtotalAmountCents) ||
    invoiceTax !== BigInt(tax.taxTotalAmountCents) ||
    invoiceNet + invoiceTax !== BigInt(tax.totalAmountCents)
  ) {
    throw new ValidationError("The locked Vietnamese VAT amounts do not reconcile.");
  }

  let replaces: VietnameseEInvoiceProviderInput["replaces"];
  if (invoice.sourceType === "invoice_correction") {
    if (
      !source?.status.xml ||
      !source.status.authority?.number ||
      source.status.replacedByInvoiceId ||
      source.status.originalInvoiceId ||
      source.status.invoiceId !== invoice.sourceId ||
      source.payload.seller.taxCode !== sellerTaxCode ||
      !review.replacement
    ) {
      throw new ValidationError(
        "A replacement requires the original accepted XML and the reviewed correction agreement."
      );
    }
    const original = source.status.authority;
    replaces = {
      series: original.series,
      issueDate: original.issueDate,
      number: original.number,
      reason: review.replacement.reason,
    };
  } else if (review.replacement) {
    throw new ValidationError(
      "The approved replacement must be linked to the original issued invoice."
    );
  }

  return {
    refId: invoice.id,
    issueDate: invoice.invoiceDate,
    series,
    seller: { name: seller.name, address: sellerAddress, taxCode: sellerTaxCode },
    buyer: { name: invoice.billToName, address: buyerAddress, taxCode: invoice.billToVatId },
    paymentMethod: review.paymentMethod,
    subtotal: tax.subtotalAmountCents,
    tax: tax.taxTotalAmountCents,
    total: tax.totalAmountCents,
    totalAmountInWords: vietnameseDongWords(tax.totalAmountCents),
    lines,
    replaces,
  };
}

type XmlInvoiceNumber = { kind: "found"; number: string } | { kind: "missing" | "invalid" };

export function sameVietnameseElectronicInvoiceNumber(first: string, second: string) {
  const removePadding = (number: string) => number.replace(/^0+(?=\d)/, "");
  return removePadding(first) === removePadding(second);
}

export function matchesVietnameseElectronicInvoiceNumber(xml: Buffer, number: string) {
  const extracted = readVietnameseElectronicInvoiceNumber(xml);
  return (
    extracted.kind === "missing" ||
    (extracted.kind === "found" && sameVietnameseElectronicInvoiceNumber(extracted.number, number))
  );
}

export function readVietnameseElectronicInvoiceNumber(xml: Buffer): XmlInvoiceNumber {
  const elements: string[] = [];
  const parser = new SaxesParser({ xmlns: true });
  let number: string | undefined;
  let headerNumberDepth = 0;
  let value = "";
  let invalid = false;
  parser.on("doctype", () => {
    invalid = true;
  });
  parser.on("opentag", ({ local }) => {
    if (headerNumberDepth) {
      invalid = true;
    } else if (local === "SHDon" && elements.at(-1) === "TTChung") {
      headerNumberDepth = elements.length + 1;
      value = "";
    }
    elements.push(local);
  });
  const appendNumber = (text: string) => {
    if (headerNumberDepth && elements.length === headerNumberDepth) {
      value += text;
    }
  };
  parser.on("text", appendNumber);
  parser.on("cdata", appendNumber);
  parser.on("closetag", () => {
    if (headerNumberDepth && elements.length === headerNumberDepth) {
      const candidate = value.trim();
      if (candidate) {
        if (
          !/^[0-9]{1,32}$/.test(candidate) ||
          (number && !sameVietnameseElectronicInvoiceNumber(number, candidate))
        ) {
          invalid = true;
        }
        number ??= candidate;
      }
      headerNumberDepth = 0;
    }
    elements.pop();
  });
  try {
    parser.write(xml.toString("utf8")).close();
  } catch {
    return { kind: "invalid" };
  }
  if (invalid) {
    return { kind: "invalid" };
  }
  return number ? { kind: "found", number } : { kind: "missing" };
}
