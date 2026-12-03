/**
 * Run once per key. If already completed, return cached value.
 * Store must be safe for concurrency (adapter responsibility).
 */
export interface IdempotencyPort {
  run<T>(key: string, fn: () => Promise<T>): Promise<T>;
}

import type { TransactionContext } from "./unit-of-work.port";

export interface TransactionalIdempotencyPort {
  runTransactional<T>(
    key: string,
    fn: (tx: TransactionContext) => Promise<T>,
    requestHash?: string
  ): Promise<T>;
}

export const TRANSACTIONAL_IDEMPOTENCY_PORT = Symbol("TransactionalIdempotencyPort");

export { IDEMPOTENCY_PORT } from "../tokens";
