import type { TransactionContext } from "@corely/kernel";
import { scheduleOutboxDispatch, type OutboxDispatchInput } from "../outbox-dispatch-scheduler";

const committedDispatches = new WeakMap<TransactionContext, OutboxDispatchInput[]>();

export function deferOutboxDispatch(tx: TransactionContext, input: OutboxDispatchInput): boolean {
  const dispatched = committedDispatches.get(tx);
  if (!dispatched) {
    return false;
  }
  dispatched.push(input);
  return true;
}

/** Collect wakeups before commit. Durable outbox rows remain recoverable if delivery fails. */
export async function withOutboxDispatch<T>(
  transaction: (run: (tx: TransactionContext) => Promise<T>) => Promise<T>,
  run: (tx: TransactionContext) => Promise<T>
): Promise<T> {
  const dispatches: OutboxDispatchInput[] = [];
  const result = await transaction(async (tx) => {
    committedDispatches.set(tx, dispatches);
    try {
      return await run(tx);
    } finally {
      committedDispatches.delete(tx);
    }
  });

  const unique = new Map(
    dispatches.map((input) => [
      `${input.outboxOnly ?? false}:${input.runAt?.getTime() ?? "now"}`,
      input,
    ])
  );
  const dedicated: Promise<boolean>[] = [];
  for (const input of unique.values()) {
    if (input.outboxOnly) {
      // Bounded scheduling attempts run after the database transaction has closed.
      dedicated.push(scheduleOutboxDispatch(input));
    } else {
      void scheduleOutboxDispatch(input);
    }
  }
  await Promise.all(dedicated);
  return result;
}
