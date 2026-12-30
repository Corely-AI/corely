import {
  PendingMobileSupportMessageSchema,
  PendingMobileSupportMessagesSchema,
  type PendingMobileSupportMessage,
} from "@corely/contracts";
import type { MobileSupportClient } from "./mobile-support";

export type { PendingMobileSupportMessage } from "@corely/contracts";

export type MobileSupportOutboxStorage = {
  load(): Promise<unknown>;
  save(messages: PendingMobileSupportMessage[]): Promise<void>;
};

/** Create one queue with durable, account-scoped storage per signed-in product session. */
export function createMobileSupportOutbox(
  client: Pick<MobileSupportClient, "start" | "followUp">,
  storage: MobileSupportOutboxStorage
) {
  let tail = Promise.resolve();
  function serialize<T>(work: () => Promise<T>) {
    const result = tail.then(work);
    tail = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }
  const load = async () => PendingMobileSupportMessagesSchema.parse((await storage.load()) ?? []);
  return {
    list: () => serialize(load),
    enqueue: (raw: PendingMobileSupportMessage) =>
      serialize(async () => {
        const message = PendingMobileSupportMessageSchema.parse(raw);
        const queue = await load();
        const previous = queue.find(
          ({ input }) => input.idempotencyKey === message.input.idempotencyKey
        );
        if (previous) {
          if (JSON.stringify(previous) !== JSON.stringify(message)) {
            throw new Error("The offline submission key belongs to a different message");
          }
          return;
        }
        await storage.save(PendingMobileSupportMessagesSchema.parse([...queue, message]));
      }),
    flush: () =>
      serialize(async () => {
        const queue = await load();
        const delivered = [];
        for (const message of queue) {
          delivered.push(
            message.threadId
              ? await client.followUp(message.threadId, message.input)
              : await client.start(message.input)
          );
          // If a server committed the command and this save fails, replay uses the same key.
          await storage.save(queue.slice(delivered.length));
        }
        return delivered;
      }),
    discard: (idempotencyKey: string) =>
      serialize(async () => {
        await storage.save(
          (await load()).filter(({ input }) => input.idempotencyKey !== idempotencyKey)
        );
      }),
  };
}
