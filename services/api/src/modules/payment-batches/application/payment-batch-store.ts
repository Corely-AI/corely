import type {
  PaymentBatchManifest,
  PaymentBatchSource,
  PaymentBatchSourceKind,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import type { PaymentBatchActor } from "../../../shared/payment-batches/payment-source";

export abstract class PaymentBatchStore {
  abstract lock(actor: PaymentBatchActor, tx: TransactionContext): Promise<void>;
  abstract find(
    actor: PaymentBatchActor,
    id: string,
    tx?: TransactionContext
  ): Promise<PaymentBatchManifest | null>;
  abstract list(
    actor: PaymentBatchActor,
    available: PaymentBatchSourceKind[],
    cursor?: string
  ): Promise<{ items: PaymentBatchManifest[]; nextCursor: string | null }>;
  abstract save(
    actor: PaymentBatchActor,
    manifest: PaymentBatchManifest,
    tx: TransactionContext
  ): Promise<void>;
  abstract reservation(
    actor: PaymentBatchActor,
    source: PaymentBatchSource,
    tx?: TransactionContext
  ): Promise<string | null>;
  abstract reserve(
    actor: PaymentBatchActor,
    source: PaymentBatchSource,
    batchId: string | null,
    tx: TransactionContext
  ): Promise<void>;
}
