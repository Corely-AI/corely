import type {
  VendorBillComparisons,
  VendorBillSuggestion,
  VendorBillSuggestions,
} from "@corely/contracts";
import type { AuditPort } from "@corely/kernel";
import { ConflictException, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { MAX_INBOUND_ATTACHMENT_BYTES } from "../../../shared/inbound-email/receipt-attachment";
import type { VendorBillDocumentsPort } from "../../documents/public";
import type { WorkspaceScope } from "./invoice-email-intake";
import type { PurchaseOrderRepositoryPort } from "./ports/purchase-order-repository.port";
import type { VendorBillRepositoryPort } from "./ports/vendor-bill-repository.port";
import { extractVendorBillXml } from "./vendor-bill-xml-suggestions";

type Actor = WorkspaceScope & { userId: string };

export class VendorBillSuggestionsService {
  constructor(
    private readonly deps: {
      bills: Pick<VendorBillRepositoryPort, "findById" | "list">;
      orders: Pick<PurchaseOrderRepositoryPort, "findById">;
      documents: Pick<VendorBillDocumentsPort, "read">;
      reader: {
        available: boolean;
        read(input: {
          bytes: Buffer;
          contentType: string;
          tenantId: string;
          userId: string;
        }): Promise<VendorBillSuggestion[]>;
      };
      assistantEnabled: (tenantId: string) => Promise<boolean>;
      audit: AuditPort;
    }
  ) {}

  async extract(scope: Actor, id: string): Promise<VendorBillSuggestions> {
    const bill = await this.bill(scope, id);
    if (!bill.sourceFilename || bill.workspaceId !== scope.workspaceId) {
      throw new NotFoundException("Original invoice not found");
    }
    if (bill.status !== "DRAFT") {
      throw new ConflictException("Only a draft can be reviewed for extracted fields");
    }
    const xml = /\.xml$/i.test(bill.sourceFilename);
    const failed = () =>
      new ServiceUnavailableException(
        "The original could not be read. You can enter the details manually."
      );
    if (
      !xml &&
      (!this.deps.reader.available || !(await this.deps.assistantEnabled(scope.tenantId)))
    ) {
      throw failed();
    }
    try {
      const original = await this.deps.documents.read(
        { ...scope, billId: id },
        MAX_INBOUND_ATTACHMENT_BYTES
      );
      if (!original) {
        throw failed();
      }
      const method = original.contentType === "application/xml" ? "XML" : "AI";
      if (method === "AI" && xml) {
        throw failed();
      }
      if (method === "AI") {
        await this.deps.audit.log({
          tenantId: scope.tenantId,
          userId: scope.userId,
          action: "purchasing.bill.original-read-by-ai",
          entityType: "VendorBill",
          entityId: id,
          metadata: { workspaceId: scope.workspaceId },
        });
      }
      return {
        revision: bill.updatedAt.toISOString(),
        sourceFilename: bill.sourceFilename,
        method,
        suggestions:
          method === "XML"
            ? extractVendorBillXml(original.bytes)
            : await this.deps.reader.read({ ...original, ...scope }),
      };
    } catch {
      // Storage and provider errors may contain private document text or access URLs.
      throw failed();
    }
  }

  async compare(
    scope: WorkspaceScope,
    id: string,
    draftBillNumber?: string
  ): Promise<VendorBillComparisons> {
    const bill = await this.bill(scope, id);
    const billNumber = draftBillNumber ?? bill.billNumber;
    const filters = {
      workspaceId: scope.workspaceId,
      excludeId: id,
      supplierPartyId: bill.supplierPartyId ?? undefined,
      pageSize: 8,
    };
    const [numbers, amounts, order] = await Promise.all([
      billNumber
        ? this.deps.bills.list(scope.tenantId, { ...filters, exactBillNumber: billNumber })
        : null,
      bill.supplierPartyId && bill.currency && bill.totals.totalCents > 0
        ? this.deps.bills.list(scope.tenantId, {
            ...filters,
            sameTotal: {
              currency: bill.currency,
              totalCents: bill.totals.totalCents,
              amountScale: bill.amountScale,
            },
          })
        : null,
      bill.purchaseOrderId ? this.deps.orders.findById(scope.tenantId, bill.purchaseOrderId) : null,
    ]);
    const duplicates = new Map<string, VendorBillComparisons["duplicates"][number]>();
    for (const [result, reason] of [
      [numbers, "BILL_NUMBER"],
      [amounts, "SUPPLIER_AND_TOTAL"],
    ] as const) {
      for (const candidate of result?.items ?? []) {
        const previous = duplicates.get(candidate.id);
        duplicates.set(candidate.id, {
          id: candidate.id,
          billNumber: candidate.billNumber,
          billDate: candidate.billDate,
          totalCents: candidate.totals.totalCents,
          amountScale: candidate.amountScale,
          currency: candidate.currency,
          matches: [...(previous?.matches ?? []), reason],
        });
      }
    }
    return {
      duplicates: [...duplicates.values()].slice(0, 8),
      purchaseOrder: order
        ? {
            id: order.id,
            number: order.poNumber,
            currency: order.currency,
            totalCents: order.totals.totalCents,
            comparison:
              !bill.supplierPartyId ||
              !bill.currency ||
              !bill.lineItems.length ||
              bill.amountScale === 0
                ? "INCOMPLETE"
                : order.supplierPartyId !== bill.supplierPartyId ||
                    order.currency !== bill.currency ||
                    order.status === "CANCELED" ||
                    order.totals.totalCents < bill.totals.totalCents
                  ? "MISMATCH"
                  : order.totals.totalCents === bill.totals.totalCents
                    ? "TOTAL_MATCH"
                    : "LOWER_TOTAL",
          }
        : null,
    };
  }

  private async bill(scope: WorkspaceScope, id: string) {
    const bill = await this.deps.bills.findById(scope.tenantId, id, scope.workspaceId);
    if (!bill) {
      throw new NotFoundException("Vendor bill not found");
    }
    return bill;
  }
}
