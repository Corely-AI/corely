import type { TransactionContext } from "@corely/kernel";
import type {
  IdempotencyStoragePort,
  StoredResponse,
} from "../../../../shared/ports/idempotency-storage.port";

export const getIdempotentResult = async <T>(params: {
  idempotency: IdempotencyStoragePort;
  actionKey: string;
  tenantId: string;
  idempotencyKey?: string;
  transaction?: TransactionContext;
}): Promise<T | null> => {
  const { idempotency, actionKey, tenantId, idempotencyKey, transaction } = params;
  if (!idempotencyKey) {
    return null;
  }
  const cached = await idempotency.get(actionKey, tenantId, idempotencyKey, transaction);
  if (!cached) {
    return null;
  }
  return cached.body as T;
};

export const storeIdempotentResult = async (params: {
  idempotency: IdempotencyStoragePort;
  actionKey: string;
  tenantId: string;
  idempotencyKey?: string;
  body: unknown;
  statusCode?: number;
  transaction?: TransactionContext;
}): Promise<void> => {
  const { idempotency, actionKey, tenantId, idempotencyKey, body, statusCode, transaction } =
    params;
  if (!idempotencyKey) {
    return;
  }
  const response: StoredResponse = {
    statusCode: statusCode ?? 200,
    body,
  };
  await idempotency.store(actionKey, tenantId, idempotencyKey, response, transaction);
};
