import { createServer, type IncomingMessage } from "node:http";
import { type AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { MisaVietnameseEInvoiceProviderAdapter } from "./misa-vietnamese-einvoice-provider.adapter";
import type { VietnameseEInvoiceProviderInput } from "../../application/ports/vietnamese-einvoice-provider.port";

const refId = "00000000-0000-4000-8000-000000000001";
const tx = "SYNTHETIC_01";
const xml =
  '<?xml version="1.0" encoding="UTF-8"?>\r\n<HDon><TTChung><SHDon>00000017</SHDon></TTChung><Signature xmlns="http://www.w3.org/2000/09/xmldsig#"><SignedInfo><SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/></SignedInfo><SignatureValue>TWF1</SignatureValue></Signature></HDon>\r\n';
const document: VietnameseEInvoiceProviderInput = {
  refId,
  series: "1C26TXX",
  issueDate: "2026-11-28",
  seller: { name: "Synthetic seller", taxCode: "0000000000", address: "Synthetic Hanoi office" },
  buyer: { name: "Synthetic buyer", taxCode: "0000000001", address: "Synthetic Da Nang office" },
  paymentMethod: "BANK_TRANSFER",
  subtotal: 5_000_001,
  tax: 400_000,
  total: 5_400_001,
  totalAmountInWords: "Năm triệu bốn trăm nghìn không trăm lẻ một đồng",
  lines: [
    {
      description: "Synthetic services",
      quantity: 1,
      unitPrice: 5_000_001,
      net: 5_000_001,
      tax: 400_000,
      kind: "REDUCED",
      rateBps: 800,
    },
  ],
};

const stop: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(stop.splice(0).map((close) => close()));
});

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.from(chunk));
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function provider(responses: Array<{ status?: number; json: unknown }>) {
  const requests: Array<{ method?: string; url?: string; token?: string; data: unknown }> = [];
  const server = createServer(async (request, response) => {
    requests.push({
      method: request.method,
      url: request.url,
      token: request.headers.authorization,
      data: await readJson(request),
    });
    const result = responses.shift() ?? { status: 501, json: {} };
    response.writeHead(result.status ?? 200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(result.json));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  stop.push(
    () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      )
  );
  return {
    requests,
    adapter: new MisaVietnameseEInvoiceProviderAdapter("synthetic-token", (url, init) => {
      const { hostname, pathname, search, protocol } = new URL(String(url));
      expect({ hostname, protocol }).toEqual({
        hostname: "testapi.meinvoice.vn",
        protocol: "https:",
      });
      return fetch(`${origin}${pathname}${search}`, init);
    }),
  };
}

describe("MISA Vietnam HSM sandbox wire contract", () => {
  it("publishes exact whole VND and reconciles a coded invoice before reading the original XML", async () => {
    const { adapter, requests } = await provider([
      {
        json: {
          success: true,
          publishInvoiceResult: JSON.stringify([
            { RefID: refId, TransactionID: tx, InvNo: "00000017", ErrorCode: "" },
          ]),
        },
      },
      {
        json: {
          success: true,
          data: JSON.stringify([{ TransactionID: tx, PublishStatus: 1, SendTaxStatus: 0 }]),
        },
      },
      {
        json: {
          success: true,
          data: JSON.stringify([
            {
              TransactionID: tx,
              PublishStatus: 1,
              SendTaxStatus: 2,
              InvoiceCode: "SYNTHETIC_AUTHORITY",
            },
          ]),
        },
      },
      {
        json: {
          success: true,
          data: JSON.stringify([{ TransactionID: tx, Data: xml, ErrorCode: "" }]),
        },
      },
    ]);
    await expect(adapter.submit(document)).resolves.toMatchObject({
      status: "SUBMITTED",
      transactionId: tx,
      number: "00000017",
    });
    expect(requests[0]).toMatchObject({
      method: "POST",
      token: "Bearer synthetic-token",
      url: "/api/integration/invoice",
      data: {
        SignType: 2,
        InvoiceData: [
          {
            RefID: refId,
            InvSeries: "1C26TXX",
            InvDate: "2026-11-28",
            CurrencyCode: "VND",
            ExchangeRate: 1,
            SellerTaxCode: "0000000000",
            BuyerTaxCode: "0000000001",
            TotalAmountOC: 5_400_001,
            IsSendEmail: false,
            InvoiceDetail: [
              { AmountWithoutVATOC: 5_000_001, VATAmountOC: 400_000, VATRateName: "8%" },
            ],
            TaxRateInfo: [
              { VATRateName: "8%", AmountWithoutVATOC: 5_000_001, VATAmountOC: 400_000 },
            ],
          },
        ],
      },
    });
    await expect(adapter.lookup(refId)).resolves.toMatchObject({ status: "SUBMITTED" });
    await expect(adapter.lookup(refId)).resolves.toMatchObject({
      status: "ACCEPTED",
      authorityCode: "SYNTHETIC_AUTHORITY",
    });
    await expect(adapter.downloadXml(tx)).resolves.toEqual(Buffer.from(xml, "utf8"));
    expect(requests[1]).toMatchObject({
      url: "/api/integration/invoice/status?invoiceWithCode=true&invoiceCalcu=false&inputType=2",
      data: [refId],
    });
    expect(requests[3]).toMatchObject({
      url: "/api/integration/invoice/Download?invoiceWithCode=true&invoiceCalcu=false&downloadDataType=Xml",
      data: [tx],
    });
  });

  it("keeps timeouts and duplicates uncertain and maps only known rejection results", async () => {
    const { adapter } = await provider([
      { status: 504, json: {} },
      { json: { success: true, data: "[]" } },
      { json: { success: false, errorCode: "InvoiceDuplicated" } },
      {
        json: {
          success: true,
          data: [{ TransactionID: tx, InvNo: "00000017", PublishStatus: 1, SendTaxStatus: 3 }],
        },
      },
      { json: { success: true, data: [{ TransactionID: "ANOTHER_DOC", data: xml }] } },
    ]);
    await expect(adapter.submit(document)).rejects.toThrow("Reconcile with the original reference");
    await expect(adapter.lookup(refId)).resolves.toEqual({ status: "NOT_VISIBLE" });
    await expect(adapter.submit(document)).resolves.toEqual({ status: "SUBMITTED" });
    await expect(adapter.lookup(refId)).resolves.toEqual({
      status: "REJECTED",
      code: "AUTHORITY_REJECTED",
      transactionId: tx,
      number: "00000017",
    });
    await expect(adapter.downloadXml(tx)).rejects.toThrow("Reconcile with the original reference");
  });

  it.each([
    { success: false, errorCode: "DuplicateInvoiceRefID" },
    { success: true, publishInvoiceResult: [{ RefID: refId, ErrorCode: "DuplicateInvoiceRefID" }] },
  ])(
    "reconciles duplicate MISA RefID publication responses by the original reference",
    async (json) => {
      const { adapter, requests } = await provider([
        { json },
        {
          json: {
            success: true,
            data: [
              {
                RefID: refId,
                TransactionID: tx,
                InvNo: "00000017",
                PublishStatus: 1,
                SendTaxStatus: 2,
                InvoiceCode: "ORIGINAL_AUTHORITY",
              },
            ],
          },
        },
      ]);
      await expect(adapter.submit(document)).resolves.toMatchObject({ status: "SUBMITTED" });
      await expect(adapter.lookup(refId)).resolves.toMatchObject({
        status: "ACCEPTED",
        transactionId: tx,
        authorityCode: "ORIGINAL_AUTHORITY",
        number: "00000017",
      });
      expect(requests[1]).toMatchObject({
        url: "/api/integration/invoice/status?invoiceWithCode=true&invoiceCalcu=false&inputType=2",
        data: [refId],
      });
    }
  );

  it("uses the documented original identity fields for a reviewed replacement", async () => {
    const { adapter, requests } = await provider([
      { json: { success: false, errorCode: "InvalidTaxCode" } },
    ]);
    const replaces = {
      series: "1C26TAA",
      number: "00000427",
      issueDate: "2026-11-15",
      reason: "Synthetic correction",
    };
    await expect(adapter.submit({ ...document, replaces })).resolves.toEqual({
      status: "REJECTED",
      code: "InvalidTaxCode",
    });
    expect(requests[0].data).toMatchObject({
      InvoiceData: [
        {
          ReferenceType: 1,
          OrgInvoiceType: 1,
          OrgInvTemplateNo: "1",
          OrgInvSeries: "C26TAA",
          OrgInvNo: "00000427",
          OrgInvDate: "2026-11-15",
          InvoiceNote: "Synthetic correction",
        },
      ],
    });
  });

  it("rejects unfinished and unsigned invoice XML and accepts the original complete bytes", async () => {
    const cdata = xml.replace(">TWF1<", "><![CDATA[TWF1]]><");
    const downloads = [
      '<?xml version="1.0"?><HDon><Signature>',
      '<HDon><Signature xmlns="http://www.w3.org/2000/09/xmldsig#"/></HDon>',
      '<HDon><Signature xmlns="http://www.w3.org/2000/09/xmldsig#"><SignedInfo/><SignatureValue> </SignatureValue></Signature></HDon>',
      "<HDon><TTChung/></HDon><!-- <Signature> is not an element -->",
      "<!DOCTYPE HDon><HDon><Signature>Mẫu</Signature></HDon>",
      xml,
      cdata,
    ];
    const { adapter } = await provider(
      downloads.map((data) => ({ json: { success: true, data: [{ TransactionID: tx, data }] } }))
    );
    for (const _invalid of downloads.slice(0, -2)) {
      await expect(adapter.downloadXml(tx)).rejects.toThrow(
        "Reconcile with the original reference"
      );
    }
    await expect(adapter.downloadXml(tx)).resolves.toEqual(Buffer.from(xml, "utf8"));
    await expect(adapter.downloadXml(tx)).resolves.toEqual(Buffer.from(cdata, "utf8"));
  });
});
