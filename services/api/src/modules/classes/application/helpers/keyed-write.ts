import type { TransactionContext, UnitOfWorkPort } from "@corely/kernel";
import type { IdempotencyStoragePort } from "../ports/idempotency.port";

/** A long session series is saved in one transaction, so it needs more than the default limit. */
const WRITE_TIMEOUT_MS = 30_000;

export type KeyedWrite<T> = {
  actionKey: string;
  tenantId: string;
  workspaceId: string;
  key: string | undefined;
  toJson: (result: T) => unknown;
  fromJson: (body: unknown) => T;
  /** Whether a result stored before keys included the workspace belongs to this workspace. */
  isOwn: (result: T, tx: TransactionContext) => boolean | Promise<boolean>;
  write: (tx: TransactionContext) => Promise<T>;
};

/**
 * Saves the records, audit entry, events and retry result in one transaction. Requests with the
 * same key run one at a time, so a repeat returns the first result or, if that request failed,
 * starts from nothing.
 */
export const runKeyedWrite = <T>(
  deps: { uow: UnitOfWorkPort; idempotency: IdempotencyStoragePort },
  { actionKey, tenantId, workspaceId, key, toJson, fromJson, isOwn, write }: KeyedWrite<T>
): Promise<T> =>
  deps.uow.withinTransaction(
    async (tx) => {
      if (!key) {
        return write(tx);
      }
      // The store is keyed by tenant, while classes records belong to a workspace.
      const scopedKey = `${workspaceId}:${key}`;
      await deps.idempotency.lock?.(actionKey, tenantId, scopedKey, tx);

      const stored = await deps.idempotency.get(actionKey, tenantId, scopedKey, tx);
      if (stored?.body) {
        return fromJson(stored.body);
      }
      // Results stored before keys included the workspace are under the plain key.
      const earlier = await deps.idempotency.get(actionKey, tenantId, key, tx);
      if (earlier?.body) {
        const result = fromJson(earlier.body);
        if (await isOwn(result, tx)) {
          return result;
        }
      }

      const result = await write(tx);
      await deps.idempotency.store(actionKey, tenantId, scopedKey, { body: toJson(result) }, tx);
      return result;
    },
    { timeoutMs: WRITE_TIMEOUT_MS }
  );
