import { z } from "zod";
import { CrmImportDestinationSchema, CrmImportCountsSchema } from "@corely/contracts";
import type { EventHandler, OutboxEvent } from "../outbox/event-handler.interface";
const schemas = {
  "crm.import.row.applied": z.object({
    workspaceId: z.string().min(1),
    jobId: z.string().min(1),
    index: z.number().int().min(0).max(999),
    destination: CrmImportDestinationSchema,
    recordId: z.string().min(1),
    action: z.enum(["CREATE", "UPDATE"]),
  }),
  "crm.import.previewed": z.object({
    workspaceId: z.string().min(1),
    jobId: z.string().min(1),
    counts: CrmImportCountsSchema,
  }),
  "crm.import.completed": z.object({
    workspaceId: z.string().min(1),
    jobId: z.string().min(1),
    counts: CrmImportCountsSchema,
  }),
  "crm.lead.created": z.object({ leadId: z.string().min(1) }),
  "party.company.changed": z.object({
    personId: z.string().min(1),
    companyId: z.string().min(1).nullable(),
  }),
};
class InvalidImportFact extends Error {
  readonly permanent = true;
}
class RecordedImportFact implements EventHandler {
  constructor(readonly eventType: keyof typeof schemas) {}
  async handle(event: OutboxEvent) {
    if (
      !event.tenantId ||
      event.eventType !== this.eventType ||
      !schemas[this.eventType].safeParse(event.payload).success
    ) {
      throw new InvalidImportFact("Invalid CRM import lifecycle fact");
    }
    // Acknowledge recorded facts without external messages. Workflow consumers require explicit registration.
  }
}
export const createCrmImportRecordedHandlers = (): EventHandler[] =>
  Object.keys(schemas).map((type) => new RecordedImportFact(type as keyof typeof schemas));
