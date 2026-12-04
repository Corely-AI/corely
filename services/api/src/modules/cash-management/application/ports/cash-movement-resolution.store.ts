import type { CashMovementExtraction } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

type OpenCashMovementResolution = {
  id: string;
  tenantId: string;
  workspaceId: string;
  conversationId: string;
  intent: string;
  extraction: CashMovementExtraction;
};

type StoredCashMovementResolution = {
  tenantId: string;
  conversationId: string;
  intent: string;
  status: string;
  version: number;
  extractionJson: unknown;
};

export abstract class CashMovementResolutionStore {
  abstract create(input: OpenCashMovementResolution): Promise<void>;
  abstract findById(
    id: string,
    tx: TransactionContext
  ): Promise<StoredCashMovementResolution | null>;
  abstract consume(
    id: string,
    expectedVersion: number,
    answer: Record<string, unknown>,
    tx: TransactionContext
  ): Promise<boolean>;
}
