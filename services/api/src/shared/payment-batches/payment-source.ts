import type {
  PaymentBatchLine,
  PaymentReconciliationEvidence,
  PaymentReconciliationLine,
} from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { createHash } from "node:crypto";

export type PaymentBatchActor = UseCaseContext & {
  tenantId: string;
  workspaceId: string;
  userId: string;
};

export type PaymentSourceLine = Pick<
  PaymentBatchLine,
  "source" | "payee" | "documentRef" | "amountMinor" | "currency" | "scale" | "dueDate"
> & {
  ownerRevision: string;
  issue: "NOT_APPROVED" | "NO_BALANCE" | "INVALID_CURRENCY" | "MISSING_PAYEE" | null;
};

export interface PaymentSourceReader {
  canAccess(actor: PaymentBatchActor, tx?: TransactionContext): Promise<boolean>;
  list(
    actor: PaymentBatchActor,
    cursor?: string
  ): Promise<{ lines: PaymentSourceLine[]; nextCursor: string | null }>;
  find(
    actor: PaymentBatchActor,
    id: string,
    tx?: TransactionContext
  ): Promise<PaymentSourceLine | null>;
  lock(actor: PaymentBatchActor, ids: string[], tx: TransactionContext): Promise<void>;
}

export const paymentSourceRevision = (basis: unknown) =>
  createHash("sha256").update(JSON.stringify(basis)).digest("hex");
export type PaymentReconciliationOwner = {
  version: string;
  payee: string | null;
  documentRef: string;
  currency: string;
  scale: number;
  outstandingMinor: number;
  settledMinor: number;
  reopened: boolean;
  closure?: PaymentReconciliationLine["ownerClosure"];
  canConfirm: boolean;
  evidence: PaymentReconciliationEvidence[];
};
