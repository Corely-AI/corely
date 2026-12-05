import { getPrismaClient, PrismaService } from "@corely/data";
import { UNIT_OF_WORK, type TransactionContext, type UnitOfWorkPort } from "@corely/kernel";
import { Inject, Injectable } from "@nestjs/common";
import type {
  BillVatBasis,
  BillVatScope,
  VendorBillVatBasisPort,
} from "../../application/ports/vendor-bill-vat-basis.port";

@Injectable()
export class PrismaVendorBillVatBasisAdapter implements VendorBillVatBasisPort {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: UnitOfWorkPort
  ) {}

  async read(scope: BillVatScope, tx?: TransactionContext): Promise<BillVatBasis | null> {
    const row = await getPrismaClient(this.prisma, tx).vendorBill.findFirst({
      where: { id: scope.billId, tenantId: scope.tenantId, workspaceId: scope.workspaceId },
      select: {
        currency: true,
        supplierPartyId: true,
        billNumber: true,
        billDate: true,
        updatedAt: true,
        status: true,
        totalCents: true,
        lines: {
          select: {
            description: true,
            quantity: true,
            unitCostCents: true,
            category: true,
            glAccountId: true,
            taxCode: true,
          },
        },
      },
    });
    if (!row) {
      return null;
    }
    const { totalCents, lines, ...basis } = row;
    return {
      ...basis,
      grossMinor: totalCents,
      lines: lines.map(({ unitCostCents, ...line }) => ({ ...line, unitCostMinor: unitCostCents })),
    };
  }

  withBill<T>(
    scope: BillVatScope,
    work: (basis: BillVatBasis | null, tx: TransactionContext) => Promise<T>
  ) {
    return this.unitOfWork.withinTransaction(async (tx) => {
      const prisma = getPrismaClient(this.prisma, tx);
      await prisma.$queryRaw`SELECT id FROM commerce."VendorBill"
        WHERE id = ${scope.billId} AND "tenantId" = ${scope.tenantId}
          AND "workspaceId" = ${scope.workspaceId} FOR UPDATE`;
      return work(await this.read(scope, tx), tx);
    });
  }
}
