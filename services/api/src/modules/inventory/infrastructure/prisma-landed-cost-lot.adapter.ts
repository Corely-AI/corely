import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";
import { LandedCostLotPort } from "../application/ports/landed-cost-lot.port";

@Injectable()
export class PrismaLandedCostLotAdapter implements LandedCostLotPort {
  constructor(private readonly prisma: PrismaService) {}

  listLinked(tenantId: string, shipmentId: string) {
    return this.prisma.inventoryLot.findMany({
      where: { tenantId, shipmentId, archivedAt: null },
      select: { id: true, productId: true },
    });
  }

  async setUnitCost(
    tenantId: string,
    lotId: string,
    unitCostCents: number,
    updatedAt: Date
  ): Promise<void> {
    await this.prisma.inventoryLot.update({
      where: { id: lotId, tenantId },
      data: { unitCostCents, updatedAt },
    });
  }
}
