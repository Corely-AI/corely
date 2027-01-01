import { HiringCommandSchema } from "@corely/contracts";
import { z } from "zod";
import type { EventHandler } from "./event-handler.interface";

const fact = z
  .object({
    workspaceId: z.string().min(1),
    id: z.string().min(1),
    version: z.number().int().positive(),
  })
  .strict();
class InvalidHiringFact extends Error {
  readonly permanent = true;
}

// Lifecycle facts are already audited. Acknowledgement has no delivery side effects.
export const hiringRecordedHandlers: EventHandler[] = HiringCommandSchema.options.map((command) => {
  const eventType = "hiring." + command.shape.type.value;
  return {
    eventType,
    async handle(event) {
      if (
        event.eventType !== eventType ||
        !event.tenantId ||
        !fact.safeParse(event.payload).success
      ) {
        throw new InvalidHiringFact("Invalid Hiring fact");
      }
    },
  };
});
