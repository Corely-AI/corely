export abstract class LandedCostLotPort {
  abstract listLinked(
    tenantId: string,
    shipmentId: string
  ): Promise<Array<{ id: string; productId: string }>>;
  abstract setUnitCost(
    tenantId: string,
    lotId: string,
    unitCostCents: number,
    updatedAt: Date
  ): Promise<void>;
}
