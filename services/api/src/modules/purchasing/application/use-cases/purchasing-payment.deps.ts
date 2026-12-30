import {
  type ClockPort,
  type IdGeneratorPort,
  type LoggerPort,
  type AuditPort,
  type OutboxPort,
  type UnitOfWorkPort,
} from "@corely/kernel";
import type { VendorBillRepositoryPort } from "../ports/vendor-bill-repository.port";
import type { BillPaymentRepositoryPort } from "../ports/bill-payment-repository.port";
import type { PurchasingSettingsRepositoryPort } from "../ports/settings-repository.port";
import type { IdempotencyStoragePort } from "../../../../shared/ports/idempotency-storage.port";
import type { AccountingApplication } from "../../../accounting/application/accounting.application";
import type { VietnameseVendorBillPosting } from "../vietnamese-vendor-bill-posting";
import type { WorkspaceRepositoryPort } from "../../../workspaces/public";
import type { SpendSafetyService } from "../../../spend-safety/public";

export type PaymentDeps = {
  logger: LoggerPort;
  billRepo: VendorBillRepositoryPort;
  paymentRepo: BillPaymentRepositoryPort;
  settingsRepo: PurchasingSettingsRepositoryPort;
  idGenerator: IdGeneratorPort;
  clock: ClockPort;
  idempotency: IdempotencyStoragePort;
  accounting: AccountingApplication;
  audit: AuditPort;
  outbox?: OutboxPort;
  vietnamesePosting?: VietnameseVendorBillPosting;
  safety?: Pick<SpendSafetyService, "assertClear">;
  unitOfWork?: UnitOfWorkPort;
  workspaces?: Pick<WorkspaceRepositoryPort, "getWorkspaceByIdWithLegalEntity">;
};
