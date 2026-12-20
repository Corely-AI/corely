import { CrmAudienceFactSchema, CrmMailBatchDispatchSchema } from "@corely/contracts";
import type { MailBatchService } from "../../../../crm-mail";
import type { EventHandler, OutboxEvent } from "../outbox/event-handler.interface";

class InvalidAudienceEvent extends Error {
  readonly permanent = true;
}

/** Sends the next slice of an approved batch; the service schedules the slice after it. */
export class CrmMailBatchDispatchHandler implements EventHandler {
  readonly eventType = "crm.mail.batch.dispatch";
  constructor(private readonly batches: MailBatchService) {}
  async handle(event: OutboxEvent) {
    const parsed = CrmMailBatchDispatchSchema.safeParse(event.payload);
    if (!event.tenantId || !parsed.success) {
      throw new InvalidAudienceEvent("Invalid batch dispatch");
    }
    const { workspaceId, batchId } = parsed.data;
    await this.batches.dispatch(event.tenantId, { workspaceId, batchId });
  }
}

const recordedFacts = [
  "crm.mail.batch.created",
  "crm.mail.batch.approved",
  "crm.mail.batch.canceled",
  "crm.mail.batch.halted",
  "crm.mail.batch.completed",
  "crm.email_permission.changed",
  "crm.suppression.added",
  "crm.suppression.removed",
  "crm.segment.created",
] as const;

class RecordedAudienceFact implements EventHandler {
  constructor(readonly eventType: string) {}
  async handle(event: OutboxEvent) {
    if (!event.tenantId || !CrmAudienceFactSchema.safeParse(event.payload).success) {
      throw new InvalidAudienceEvent("Invalid CRM audience fact");
    }
    // Recorded facts only; they never send mail or start workflows.
  }
}

export const createCrmAudienceRecordedHandlers = (): EventHandler[] =>
  recordedFacts.map((type) => new RecordedAudienceFact(type));
