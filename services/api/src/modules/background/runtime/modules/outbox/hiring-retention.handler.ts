import { z } from "zod";
import type { HiringRetention } from "../../../../hiring/public";
import type { EventHandler, OutboxEvent } from "./event-handler.interface";

export class HiringRetentionHandler implements EventHandler {
  readonly eventType = "hiring.retention.due";
  constructor(private readonly retention: HiringRetention) {}
  async handle(event: OutboxEvent) {
    const { workspaceId, id } = z
      .object({ workspaceId: z.string().min(1), id: z.string().uuid() })
      .strict()
      .parse(event.payload);
    if (!event.tenantId || event.eventType !== this.eventType) {
      throw new Error("Missing retention authority");
    }
    await this.retention.run({ tenantId: event.tenantId, workspaceId }, id);
  }
}
