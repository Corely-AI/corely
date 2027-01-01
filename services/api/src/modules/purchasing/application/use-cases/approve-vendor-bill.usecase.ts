import {
  BaseUseCase,
  type Result,
  type TransactionContext,
  type UseCaseContext,
  type UseCaseError,
  NotFoundError,
  ValidationError,
  err,
  ok,
  RequireTenant,
} from "@corely/kernel";
import type { ApproveVendorBillInput, ApproveVendorBillOutput } from "@corely/contracts";
import { toVendorBillDto } from "../mappers/purchasing-dto.mapper";
import type { VendorBillDeps } from "./purchasing-bill.deps";
import { publishFinanceRuleOwnerEvent } from "../../../../shared/finance-inbox/finance-rule-owner";

@RequireTenant()
export class ApproveVendorBillUseCase extends BaseUseCase<
  ApproveVendorBillInput,
  ApproveVendorBillOutput
> {
  constructor(private readonly services: VendorBillDeps) {
    super({ logger: services.logger });
  }

  protected async handle(
    input: ApproveVendorBillInput,
    ctx: UseCaseContext
  ): Promise<Result<ApproveVendorBillOutput, UseCaseError>> {
    if (ctx.transaction) {
      return this.approve(input, ctx, ctx.transaction);
    }
    return this.services.unitOfWork
      ? this.services.unitOfWork.withinTransaction((tx) => this.approve(input, ctx, tx))
      : this.approve(input, ctx);
  }

  private async approve(
    input: ApproveVendorBillInput,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<Result<ApproveVendorBillOutput, UseCaseError>> {
    const tenantId = ctx.tenantId!;
    if (!ctx.userId) {
      return err(new ValidationError("userId is required"));
    }

    const vendorBill = tx
      ? await this.services.repo.findByIdForUpdate(
          tenantId,
          input.vendorBillId,
          ctx.workspaceId,
          tx
        )
      : await this.services.repo.findById(tenantId, input.vendorBillId, ctx.workspaceId);
    if (!vendorBill) {
      return err(new NotFoundError("Vendor bill not found"));
    }
    await this.services.review?.assertDirectApprovalAllowed(vendorBill, tx);

    if (
      vendorBill.sourceFilename &&
      vendorBill.supplierPartyId &&
      !(await this.services.supplierQuery.getSupplierById(tenantId, vendorBill.supplierPartyId, tx))
    ) {
      return err(new ValidationError("Supplier not found"));
    }

    const now = this.services.clock.now();
    try {
      vendorBill.approve(now, now);
    } catch (error) {
      return err(new ValidationError((error as Error).message));
    }
    await this.services.review?.reserveApprovedBillNumber(vendorBill, tx);
    await this.services.repo.save(tenantId, vendorBill, tx);
    if (tx && this.services.outbox && vendorBill.workspaceId) {
      await publishFinanceRuleOwnerEvent(
        this.services.outbox,
        tenantId,
        {
          workspaceId: vendorBill.workspaceId,
          actorUserId: ctx.userId,
          source: { kind: "BILL", id: vendorBill.id },
          revision: vendorBill.updatedAt.toISOString(),
          occurredAt: now.toISOString(),
          event: "APPROVED",
        },
        tx
      );
    }

    await this.services.audit.log(
      {
        tenantId,
        userId: ctx.userId,
        action: "purchasing.bill.approved",
        entityType: "VendorBill",
        entityId: vendorBill.id,
      },
      tx
    );

    return ok({ vendorBill: toVendorBillDto(vendorBill) });
  }
}
