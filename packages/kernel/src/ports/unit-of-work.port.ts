/**
 * Opaque transaction context handle.
 * Infrastructure layer will provide actual implementation (e.g., Prisma TransactionClient).
 */
export interface TransactionContext {
  readonly __brand: unique symbol;
}

export interface UnitOfWorkPort {
  /**
   * Executes the given function within a transaction boundary.
   * The transaction context is passed to the function for use by repositories.
   */
  withinTransaction<T>(
    fn: (tx: TransactionContext) => Promise<T>,
    /** Overrides the client's default limit for a write that takes many statements. */
    options?: { timeoutMs?: number }
  ): Promise<T>;
}

export { UNIT_OF_WORK } from "../tokens";
