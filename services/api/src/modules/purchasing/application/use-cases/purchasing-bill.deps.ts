import {
  type ClockPort,
  type IdGeneratorPort,
  type LoggerPort,
  type AuditPort,
  type OutboxPort,
  type UnitOfWorkPort,
} from "@corely/kernel";
import type { VendorBillRepositoryPort } from "../ports/vendor-bill-repository.port";
import type { PurchasingSettingsRepositoryPort } from "../ports/settings-repository.port";
import type { PurchasingAccountMappingRepositoryPort } from "../ports/account-mapping-repository.port";
import type { SupplierQueryPort } from "../ports/supplier-query.port";
import type { IdempotencyStoragePort } from "../../../../shared/ports/idempotency-storage.port";
import type { AccountingApplication, AccountingLedgerQueries } from "../../../accounting/public";
import type { VendorBillLineItem } from "../../domain/purchasing.types";
import type { VietnameseVendorBillPosting } from "../vietnamese-vendor-bill-posting";
import type { WorkspaceRepositoryPort } from "../../../workspaces/public";
import type { VendorBillReviewService } from "../vendor-bill-review";
import type { SpendSafetyService } from "../../../spend-safety/public";

export type VendorBillDeps = {
  logger: LoggerPort;
  repo: VendorBillRepositoryPort;
  settingsRepo: PurchasingSettingsRepositoryPort;
  mappingRepo: PurchasingAccountMappingRepositoryPort;
  idGenerator: IdGeneratorPort;
  clock: ClockPort;
  idempotency: IdempotencyStoragePort;
  supplierQuery: SupplierQueryPort;
  accounting: AccountingApplication;
  ledger: Pick<AccountingLedgerQueries, "findSourceEntry">;
  audit: AuditPort;
  outbox?: OutboxPort;
  vietnamesePosting?: VietnameseVendorBillPosting;
  unitOfWork?: UnitOfWorkPort;
  review?: Pick<
    VendorBillReviewService,
    "assertDirectApprovalAllowed" | "getRoute" | "reserveApprovedBillNumber"
  >;
  safety?: Pick<SpendSafetyService, "assertClear">;
  workspaces?: Pick<WorkspaceRepositoryPort, "getWorkspaceByIdWithLegalEntity">;
};

export const resolveAccountForLine = async (params: {
  line: VendorBillLineItem;
  tenantId: string;
  supplierPartyId: string;
  mappingRepo: PurchasingAccountMappingRepositoryPort;
  defaultExpenseAccountId?: string | null;
}): Promise<string | null> => {
  if (params.line.glAccountId) {
    return params.line.glAccountId;
  }
  if (params.line.category) {
    const mapping = await params.mappingRepo.findBySupplierCategory(
      params.tenantId,
      params.supplierPartyId,
      params.line.category
    );
    if (mapping) {
      return mapping.glAccountId;
    }
  }
  return params.defaultExpenseAccountId ?? null;
};
