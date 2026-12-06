import { type TransactionContext } from "./unit-of-work.port";

export type OutboxEventEnvelope = {
  eventType: string;
  payload: unknown;
  tenantId: string | null;
  correlationId?: string;
  availableAt?: Date;
  dispatch?: "outbox-only";
};

export interface OutboxPort {
  enqueue(event: OutboxEventEnvelope, tx?: TransactionContext): Promise<void>;
}

export { OUTBOX_PORT } from "../tokens";
