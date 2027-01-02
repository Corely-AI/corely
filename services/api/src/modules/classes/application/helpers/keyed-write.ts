import type { TransactionContext, UnitOfWorkPort } from "@corely/kernel";
import type { IdempotencyStoragePort } from "../ports/idempotency.port";

/**
 * A long session series or the attendance of a large class is saved in one transaction, so it
 * needs more than the default limit.
 */
export const WRITE_TIMEOUT_MS = 30_000;

export type KeyedWrite<T> = {
  actionKey: string;
  tenantId: string;
  workspaceId: string;
  key: string | undefined;
  toJson: (result: T) => unknown;
  fromJson: (body: unknown) => T;
  /** Whether a result stored before they were scoped to a workspace belongs to this one. */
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
      // The store is keyed by tenant, while classes records belong to a workspace. The workspace
      // goes into the action, which callers cannot choose, so that no key they send can match a
      // result of another workspace or one stored under the plain action.
      const scopedAction = `${actionKey}@${workspaceId}`;
      await deps.idempotency.lock?.(scopedAction, tenantId, key, tx);

      const stored = await deps.idempotency.get(scopedAction, tenantId, key, tx);
      if (stored?.body) {
        return fromJson(stored.body);
      }
      // Results stored before they were scoped to a workspace are under the plain action.
      const earlier = await deps.idempotency.get(actionKey, tenantId, key, tx);
      if (earlier?.body) {
        const result = fromJson(earlier.body);
        if (await isOwn(result, tx)) {
          return result;
        }
      }

      const result = await write(tx);
      await deps.idempotency.store(scopedAction, tenantId, key, { body: toJson(result) }, tx);
      return result;
    },
    { timeoutMs: WRITE_TIMEOUT_MS }
  );
