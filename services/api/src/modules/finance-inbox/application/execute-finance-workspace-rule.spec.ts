import type {
  FinanceRuleOwnerEvent,
  FinanceWorkspaceRule,
  PaymentBatchLine,
} from "@corely/contracts";
import {
  ConflictError,
  type AuditPort,
  type ClockPort,
  type OutboxPort,
  type TransactionContext,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { expect, it } from "vitest";
import { mock } from "vitest-mock-extended";
import type { PaymentSourceLine } from "../../../shared/payment-batches/payment-source";
import { ClaimPaymentSource } from "../../expenses/claim-payment-source.public";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { PaymentBatchHandoffService, PaymentBatchService } from "../../payment-batches/public";
import { TenantEntitlementService } from "../../platform/public";
import { SupplierTopUps, VendorBillReviewService } from "../../purchasing/public";
import { VendorBillPaymentSource } from "../../purchasing/vendor-bill-payment-source.public";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import { ExecuteFinanceWorkspaceRule } from "./execute-finance-workspace-rule";
import { FinanceWorkspaceRuleStore } from "./finance-workspace-rule-store";
import { ManageFinanceWorkspaceRules } from "./manage-finance-workspace-rules";

const now = new Date("2026-03-20T14:00:00.000Z");
const scope = { tenantId: "synthetic-tenant", workspaceId: "synthetic-workspace" };
const input: FinanceRuleOwnerEvent = {
  workspaceId: scope.workspaceId,
  actorUserId: "authorizing-owner",
  source: { kind: "CLAIM", id: "synthetic-claim" },
  revision: "4",
  occurredAt: now.toISOString(),
  event: "SETTLEMENT_RECORDED",
};
const rule: FinanceWorkspaceRule = {
  id: "5b5660a7-6d3c-4c62-9435-ce2d26ff70f7",
  name: "Rail claim follow-up",
  enabled: true,
  condition: { documentKind: "CLAIM", payer: "PERSONAL_PAID", category: "travel" },
  onApproval: "PREPARE_DRAFT",
  followUps: ["SETTLEMENT"],
};

function fixture() {
  const store = mock<FinanceWorkspaceRuleStore>();
  store.read.mockResolvedValue({
    version: 1,
    enabled: true,
    rules: [rule],
    updatedAt: now.toISOString(),
  });
  store.receipt.mockResolvedValue(null);
  const workspaces = mock<AuthorizeWorkspaceUseCase>();
  workspaces.execute.mockResolvedValue({ name: "Synthetic workspace" });
  const permissions = mock<GetWorkspacePermissionsUseCase>();
  permissions.execute.mockResolvedValue({
    permissions: { allowed: [], denied: [], allowAll: true },
  });
  const entitlements = mock<TenantEntitlementService>();
  entitlements.isAppEnabled.mockResolvedValue(true);
  const claims = mock<ClaimPaymentSource>();
  claims.financeRuleFacts.mockResolvedValue({
    sample: rule.condition,
    revision: input.revision,
    settled: true,
    hasPendingReview: false,
  });
  const batches = mock<PaymentBatchService>();
  const handoff = mock<PaymentBatchHandoffService>();
  const work = mock<UnitOfWorkPort>();
  const txs: TransactionContext[] = [];
  work.withinTransaction.mockImplementation(async (run) => {
    const tx = mock<TransactionContext>();
    txs.push(tx);
    return run(tx);
  });
  const outbox = mock<OutboxPort>();
  const clock = mock<ClockPort>();
  clock.now.mockReturnValue(now);
  const execute = new ExecuteFinanceWorkspaceRule(
    store,
    mock<ManageFinanceWorkspaceRules>(),
    workspaces,
    permissions,
    entitlements,
    mock<VendorBillPaymentSource>(),
    mock<VendorBillReviewService>(),
    mock<SupplierTopUps>(),
    claims,
    batches,
    handoff,
    work,
    mock<AuditPort>(),
    outbox,
    clock
  );
  return { execute, store, claims, batches, handoff, outbox, txs };
}

it("keeps settlement notifications private to Finance users with access to this record", async () => {
  const { execute, claims, handoff, outbox } = fixture();
  handoff.financeAssignment.mockResolvedValue({
    userIds: ["workspace-reviewer", "actual-finance-reader"],
    language: "de",
  });
  claims.canAccess.mockImplementation(async ({ userId }) => userId === "actual-finance-reader");
  claims.find.mockResolvedValue(mock<PaymentSourceLine>());
  expect(await execute.handle(scope.tenantId, input)).toMatchObject({ status: "SUCCEEDED" });
  expect(outbox.enqueue).toHaveBeenCalledTimes(1);
  expect(outbox.enqueue.mock.calls[0][0].payload).toMatchObject({
    recipientUserIds: ["actual-finance-reader"],
    title: "Eine Zahlung wurde erfasst",
  });
  expect(claims.find).toHaveBeenCalledWith(
    expect.objectContaining({ userId: "actual-finance-reader" }),
    input.source.id,
    expect.anything()
  );
});

it("records a native owner failure only after rollback, leaving the action retryable", async () => {
  const { execute, claims, batches, store, txs } = fixture();
  claims.canAccess.mockResolvedValue(true);
  batches.requireRuleSelection.mockResolvedValue(
    mock<PaymentBatchLine>({ state: "READY", revision: "a".repeat(64) })
  );
  batches.create.mockRejectedValue(new ConflictError("The source reservation changed"));
  expect(await execute.handle(scope.tenantId, { ...input, event: "APPROVED" })).toMatchObject({
    action: "PREPARE_DRAFT",
    status: "FAILED",
    reason: "UNAVAILABLE",
    attempts: 1,
    batchId: null,
  });
  expect(txs).toHaveLength(2);
  expect(store.saveReceipt).toHaveBeenCalledTimes(1);
  expect(store.saveReceipt.mock.calls[0][2]).toBe(txs[1]);
});
