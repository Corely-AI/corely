import { z } from "zod";
import { SaxesParser } from "saxes";
import {
  VietnameseEInvoiceProviderPort,
  VietnameseEInvoiceProviderUncertain,
  type VietnameseEInvoiceProviderInput,
  type VietnameseEInvoiceProviderResult,
} from "../../application/ports/vietnamese-einvoice-provider.port";

const sandboxUrl = "https://testapi.meinvoice.vn/api/integration/invoice";
const codedInvoiceQuery = "invoiceWithCode=true&invoiceCalcu=false";
const maxResponseBytes = 2 * 1024 * 1024;
const safeCode = z.string().regex(/^[A-Za-z0-9:_-]{1,80}$/);
const providerReference = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);

function isCompleteInvoiceXml(xml: string): boolean {
  const parser = new SaxesParser({ xmlns: true });
  let depth = 0;
  let invoiceRoot = false;
  const signatureNamespace = "http://www.w3.org/2000/09/xmldsig#";
  let signatureDepth = 0;
  let valueDepth = 0;
  let signedInfo = false;
  let value = "";
  let hasSignature = false;
  parser.on("doctype", () => {
    throw new VietnameseEInvoiceProviderUncertain();
  });
  parser.on("opentag", (element) => {
    depth++;
    if (depth === 1) {
      invoiceRoot = element.local === "HDon";
    } else if (
      !signatureDepth &&
      element.local === "Signature" &&
      element.uri === signatureNamespace
    ) {
      signatureDepth = depth;
      signedInfo = false;
    } else if (
      depth === signatureDepth + 1 &&
      signatureDepth &&
      element.local === "SignedInfo" &&
      element.uri === signatureNamespace
    ) {
      signedInfo = true;
    } else if (
      depth === signatureDepth + 1 &&
      signedInfo &&
      element.local === "SignatureValue" &&
      element.uri === signatureNamespace
    ) {
      valueDepth = depth;
      value = "";
    }
  });
  const appendSignatureValue = (text: string) => {
    if (valueDepth && depth === valueDepth) {
      value += text;
    }
  };
  parser.on("text", appendSignatureValue);
  parser.on("cdata", appendSignatureValue);
  parser.on("closetag", () => {
    if (depth === valueDepth) {
      const encoded = value.replace(/\s/g, "");
      hasSignature ||=
        /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded) &&
        encoded.length > 0;
      valueDepth = 0;
    }
    if (depth === signatureDepth) {
      signatureDepth = 0;
    }
    depth--;
  });
  try {
    parser.write(xml).close();
    return invoiceRoot && hasSignature;
  } catch {
    return false;
  }
}
const rejectedDocumentCodes = new Set([
  "invalidtaxcode",
  "invalidinvno",
  "invalidvatpercentage",
  "invoicepublishnotexist",
  "invalidxmldata",
  "invalidsignature",
  "signatureempty",
  "invoiceissueddate",
]);

const envelope = z.object({
  success: z.boolean(),
  errorCode: z.string().nullish(),
  data: z.unknown(),
  publishInvoiceResult: z.unknown(),
});

const publication = z.object({
  RefID: z.string().uuid(),
  TransactionID: providerReference.nullish(),
  InvNo: z.string().max(32).nullish(),
  ErrorCode: z.string().nullish(),
});

const status = z.object({
  RefID: z.string().uuid().optional(),
  TransactionID: providerReference.nullish(),
  PublishStatus: z.number().int(),
  ReferenceType: z.number().int().optional(),
  SendTaxStatus: z.number().int(),
  InvoiceCode: providerReference.nullish(),
  InvNo: z.string().max(32).nullish(),
  IsDelete: z.boolean().optional(),
});

const xmlDownload = z.object({
  TransactionID: providerReference,
  data: z.string().optional(),
  Data: z.string().optional(),
  ErrorCode: z.string().nullish(),
});

function readRows<T>(value: unknown, row: z.ZodType<T>): T[] {
  try {
    return z.array(row).parse(typeof value === "string" ? JSON.parse(value) : value);
  } catch {
    throw new VietnameseEInvoiceProviderUncertain();
  }
}

function invoiceData(input: VietnameseEInvoiceProviderInput) {
  const rates = new Map<
    string,
    { VATRateName: string; AmountWithoutVATOC: number; VATAmountOC: number }
  >();
  const details = input.lines.map((line, index) => {
    const VATRateName = line.kind === "EXEMPT" ? "KCT" : `${line.rateBps / 100}%`;
    const rate = rates.get(VATRateName) ?? { VATRateName, AmountWithoutVATOC: 0, VATAmountOC: 0 };
    rate.AmountWithoutVATOC += line.net;
    rate.VATAmountOC += line.tax;
    rates.set(VATRateName, rate);
    return {
      ItemType: 1,
      LineNumber: index + 1,
      ItemName: line.description,
      Quantity: line.quantity,
      UnitPrice: line.unitPrice,
      AmountOC: line.net,
      Amount: line.net,
      AmountWithoutVATOC: line.net,
      VATRateName,
      VATAmountOC: line.tax,
      VATAmount: line.tax,
    };
  });
  const original = input.replaces;
  return {
    RefID: input.refId,
    InvSeries: input.series,
    InvDate: input.issueDate,
    CurrencyCode: "VND",
    ExchangeRate: 1,
    IsSendEmail: false,
    PaymentMethodName: input.paymentMethod === "BANK_TRANSFER" ? "CK" : "TM",
    SellerLegalName: input.seller.name,
    SellerTaxCode: input.seller.taxCode,
    SellerAddress: input.seller.address,
    BuyerLegalName: input.buyer.name,
    BuyerTaxCode: input.buyer.taxCode,
    BuyerAddress: input.buyer.address,
    TotalSaleAmountOC: input.subtotal,
    TotalSaleAmount: input.subtotal,
    TotalAmountWithoutVATOC: input.subtotal,
    TotalAmountWithoutVAT: input.subtotal,
    DiscountRate: 0,
    TotalDiscountAmountOC: 0,
    TotalDiscountAmount: 0,
    TotalVATAmountOC: input.tax,
    TotalVATAmount: input.tax,
    TotalAmountOC: input.total,
    TotalAmount: input.total,
    TotalAmountInWords: input.totalAmountInWords,
    InvoiceDetail: details,
    TaxRateInfo: [...rates.values()],
    OptionUserDefined: {
      MainCurrency: "VND",
      AmountDecimalDigits: "0",
      AmountOCDecimalDigits: "0",
      UnitPriceOCDecimalDigits: "0",
      UnitPriceDecimalDigits: "0",
      QuantityDecimalDigits: "6",
      CoefficientDecimalDigits: "0",
      ExchangRateDecimalDigits: "0",
    },
    ...(original && {
      ReferenceType: 1,
      OrgInvoiceType: 1,
      OrgInvTemplateNo: original.series.slice(0, 1),
      OrgInvSeries: original.series.slice(1),
      OrgInvNo: original.number,
      OrgInvDate: original.issueDate,
      InvoiceNote: original.reason,
    }),
  };
}

function definitiveRejection(code: string | null | undefined) {
  const parsed = safeCode.safeParse(code);
  if (
    parsed.success &&
    (rejectedDocumentCodes.has(parsed.data.toLowerCase()) || /^RequireInfo_/i.test(parsed.data))
  ) {
    return parsed.data;
  }
  return undefined;
}

export class MisaVietnameseEInvoiceProviderAdapter extends VietnameseEInvoiceProviderPort {
  constructor(
    private readonly token?: string,
    private readonly transport: typeof fetch = fetch
  ) {
    super();
  }

  get available() {
    return Boolean(this.token);
  }

  async submit(input: VietnameseEInvoiceProviderInput): Promise<VietnameseEInvoiceProviderResult> {
    const result = await this.post("", { SignType: 2, InvoiceData: [invoiceData(input)] });
    if (!result.success) {
      const code = definitiveRejection(result.errorCode);
      return code ? { status: "REJECTED", code } : { status: "SUBMITTED" };
    }
    const rows = readRows(result.publishInvoiceResult, publication);
    if (rows.length !== 1 || rows[0].RefID.toLowerCase() !== input.refId.toLowerCase()) {
      throw new VietnameseEInvoiceProviderUncertain();
    }
    const row = rows[0];
    const code = definitiveRejection(row.ErrorCode);
    return {
      status: code && !row.TransactionID ? "REJECTED" : "SUBMITTED",
      transactionId: row.TransactionID ?? undefined,
      number: row.InvNo || undefined,
      code,
    };
  }

  async lookup(refId: string): Promise<VietnameseEInvoiceProviderResult> {
    const result = await this.post(`/status?${codedInvoiceQuery}&inputType=2`, [refId]);
    if (!result.success) {
      throw new VietnameseEInvoiceProviderUncertain();
    }
    const rows = readRows(result.data, status);
    if (!rows.length) {
      return { status: "NOT_VISIBLE" };
    }
    const row = rows[0];
    if (
      rows.length !== 1 ||
      (row.RefID && row.RefID.toLowerCase() !== refId.toLowerCase()) ||
      row.IsDelete
    ) {
      throw new VietnameseEInvoiceProviderUncertain();
    }
    if (row.SendTaxStatus === 3) {
      return {
        status: "REJECTED",
        transactionId: row.TransactionID ?? undefined,
        number: row.InvNo || undefined,
        code: "AUTHORITY_REJECTED",
      };
    }
    if (row.PublishStatus > 0 && row.SendTaxStatus === 2 && row.TransactionID && row.InvoiceCode) {
      return {
        status: "ACCEPTED",
        transactionId: row.TransactionID,
        authorityCode: row.InvoiceCode,
        number: row.InvNo || undefined,
        referenceType: row.ReferenceType,
      };
    }
    return {
      status: "SUBMITTED",
      transactionId: row.TransactionID ?? undefined,
      number: row.InvNo || undefined,
    };
  }

  async downloadXml(transactionId: string): Promise<Buffer> {
    const output = await this.post(`/Download?${codedInvoiceQuery}&downloadDataType=Xml`, [
      transactionId,
    ]);
    if (!output.success) {
      throw new VietnameseEInvoiceProviderUncertain();
    }
    const rows = readRows(output.data, xmlDownload);
    const row = rows[0];
    const xml = row?.data ?? row?.Data;
    if (
      rows.length !== 1 ||
      row.TransactionID !== transactionId ||
      row.ErrorCode ||
      !xml ||
      !isCompleteInvoiceXml(xml)
    ) {
      throw new VietnameseEInvoiceProviderUncertain();
    }
    return Buffer.from(xml, "utf8");
  }

  private async post(path: string, body: unknown) {
    try {
      if (!this.token) {
        throw new VietnameseEInvoiceProviderUncertain();
      }
      const response = await this.transport(`${sandboxUrl}${path}`, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(12000),
        headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok || !response.body) {
        throw new VietnameseEInvoiceProviderUncertain();
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        totalBytes += chunk.value.byteLength;
        if (totalBytes > maxResponseBytes) {
          await reader.cancel();
          throw new VietnameseEInvoiceProviderUncertain();
        }
        chunks.push(chunk.value);
      }
      return envelope.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    } catch {
      throw new VietnameseEInvoiceProviderUncertain();
    }
  }
}
