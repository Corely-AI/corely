import { Injectable } from "@nestjs/common";
import { getPrismaClient, PrismaService } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import {
  SupplierInvoiceRequestRepository,
  type SupplierInvoiceRequest,
} from "../../application/ports/supplier-invoice-request.repository";

@Injectable()
export class PrismaSupplierInvoiceRequestRepository extends SupplierInvoiceRequestRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async findOrder(tenantId: string, orderId: string, tx?: TransactionContext) {
    const order = await getPrismaClient(this.prisma, tx).purchaseOrder.findFirst({
      where: { id: orderId, tenantId },
      select: {
        id: true,
        workspaceId: true,
        schedulePriceToleranceMinor: true,
        poNumber: true,
        status: true,
        supplierPartyId: true,
        currency: true,
        lines: {
          orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
          select: { description: true, quantity: true, unitCostCents: true, unitPriceUnset: true },
        },
      },
    });
    if (!order) {
      return null;
    }
    const { lines, ...header } = order;
    return {
      ...header,
      lineItems: lines.map(({ unitPriceUnset, ...line }) => ({
        ...line,
        ...(unitPriceUnset ? { unitPriceUnset } : {}),
      })),
    };
  }

  async lockOrder(tenantId: string, orderId: string, tx: TransactionContext): Promise<void> {
    await getPrismaClient(this.prisma, tx).$queryRaw`
      SELECT "id" FROM "commerce"."PurchaseOrder"
      WHERE "id" = ${orderId} AND "tenantId" = ${tenantId}
      FOR UPDATE
    `;
  }

  findByOrder(tenantId: string, orderId: string, tx?: TransactionContext) {
    return getPrismaClient(this.prisma, tx).supplierInvoiceRequest.findUnique({
      where: { purchaseOrderId: orderId, tenantId },
    });
  }

  findById(id: string, tx?: TransactionContext) {
    return getPrismaClient(this.prisma, tx).supplierInvoiceRequest.findUnique({ where: { id } });
  }

  async save(request: SupplierInvoiceRequest, tx: TransactionContext): Promise<void> {
    const { id, tenantId, workspaceId, purchaseOrderId, supplierPartyId, ...mutable } = request;
    const confirmedDeliveryId = request.emailSubject ? request.deliveryId : null;
    await getPrismaClient(this.prisma, tx).supplierInvoiceRequest.upsert({
      where: { id, tenantId, workspaceId, purchaseOrderId, supplierPartyId },
      create: { ...request, confirmedDeliveryId },
      update: { ...mutable, confirmedDeliveryId },
    });
  }

  async markSubmitted(
    { id, tenantId, workspaceId }: SupplierInvoiceRequest,
    vendorBillId: string,
    completedWithOriginal: boolean,
    submissionFingerprint: string,
    tx: TransactionContext
  ): Promise<void> {
    const { count } = await getPrismaClient(this.prisma, tx).supplierInvoiceRequest.updateMany({
      where: { id, tenantId, workspaceId, vendorBillId: null },
      data: { vendorBillId, completedWithOriginal, submissionFingerprint },
    });
    if (count !== 1) {
      throw new Error("Supplier invoice request changed during submission");
    }
  }

  async recordDelivery(
    { id, tenantId, workspaceId, deliveryId }: SupplierInvoiceRequest,
    outcome: "sent" | "retry",
    at: Date,
    tx?: TransactionContext
  ): Promise<void> {
    await getPrismaClient(this.prisma, tx).supplierInvoiceRequest.updateMany({
      where: { id, tenantId, workspaceId, deliveryId, deliveredAt: null },
      data:
        outcome === "sent" ? { deliveredAt: at, deliveryErrorAt: null } : { deliveryErrorAt: at },
    });
  }
}
