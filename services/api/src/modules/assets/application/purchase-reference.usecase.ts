import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { SetPurchaseReferenceSchema, type PurchaseReference } from "@corely/contracts";
import {
  AUDIT_PORT,
  type AuditPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { AssetsRuleViolation } from "../domain/assets-rule-violation";
import { AssetsAccessService, EquipmentPermissionSets } from "./assets-access.service";
import { AssetsCommandRunner, staleVersion } from "./assets-command-runner";
import {
  ASSETS_REPOSITORY,
  type AssetsRepositoryPort,
  type AssetsScope,
} from "./ports/assets-repository.port";
import {
  FOLLOW_UP_REPOSITORY,
  type FollowUpRepositoryPort,
} from "./ports/follow-up-repository.port";
import { VENDOR_BILL_LINKS, type VendorBillLinksPort } from "./ports/vendor-bill-links.port";

/**
 * Optional link from an item to the bill it was bought with. Assets stores only the bill id; the
 * number and date are read from Purchasing with the reader's own access, and no amount is shown.
 */
@Injectable()
export class PurchaseReferenceUseCase {
  constructor(
    @Inject(ASSETS_REPOSITORY) private readonly repo: AssetsRepositoryPort,
    @Inject(FOLLOW_UP_REPOSITORY) private readonly references: FollowUpRepositoryPort,
    private readonly access: AssetsAccessService,
    private readonly runner: AssetsCommandRunner,
    @Inject(VENDOR_BILL_LINKS) private readonly bills: VendorBillLinksPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort
  ) {}

  async get(equipmentId: string, ctx: UseCaseContext): Promise<PurchaseReference> {
    const { scope } = await this.access.authorize(ctx, EquipmentPermissionSets.read);
    await this.requireEquipment(scope, equipmentId);
    return this.project(scope, equipmentId, ctx);
  }

  set(equipmentId: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const input = SetPurchaseReferenceSchema.parse(body);
    return this.runner.execute<PurchaseReference>({
      ctx,
      permissions: EquipmentPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["purchase-reference.set", equipmentId, input],
      replay: (auth, _reference, tx) => this.project(auth.scope, equipmentId, ctx, tx),
      run: async (auth, tx) => {
        const equipment = await this.requireEquipment(auth.scope, equipmentId, tx);
        if (equipment.archivedAt) {
          throw new AssetsRuleViolation("EQUIPMENT_ARCHIVED", "Restore the equipment first");
        }
        const stored = await this.references.getPurchaseReference(auth.scope, equipmentId, tx);
        const version = stored?.version ?? 0;
        if (version !== input.version) {
          throw staleVersion();
        }
        if (input.vendorBillId && !(await this.bills.find(input.vendorBillId, ctx, tx))) {
          throw new AssetsRuleViolation(
            "BILL_UNAVAILABLE",
            "Link a bill you can open, or leave the link empty"
          );
        }
        await this.references.savePurchaseReference(
          auth.scope,
          equipmentId,
          { version: version + 1, vendorBillId: input.vendorBillId },
          tx
        );
        await this.audit.log(
          {
            tenantId: auth.scope.tenantId,
            userId: auth.userId,
            action: input.vendorBillId ? "assets.bill.linked" : "assets.bill.unlinked",
            entityType: "Equipment",
            entityId: equipmentId,
            metadata: { workspaceId: auth.scope.workspaceId, version: version + 1 },
          },
          tx
        );
        return {
          result: await this.project(auth.scope, equipmentId, ctx, tx),
          reference: { kind: "equipment", id: equipmentId },
        };
      },
    });
  }

  private async requireEquipment(scope: AssetsScope, id: string, tx?: TransactionContext) {
    const equipment = await this.repo.getEquipment(scope, id, tx);
    if (!equipment) {
      throw new NotFoundException("Equipment not found");
    }
    return equipment;
  }

  private async project(
    scope: AssetsScope,
    equipmentId: string,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<PurchaseReference> {
    const stored = await this.references.getPurchaseReference(scope, equipmentId, tx);
    if (!stored?.vendorBillId) {
      return { status: "none", version: stored?.version ?? 0 };
    }
    const bill = await this.bills.find(stored.vendorBillId, ctx, tx);
    return bill
      ? { status: "available", version: stored.version, ...bill }
      : { status: "unavailable", version: stored.version };
  }
}
