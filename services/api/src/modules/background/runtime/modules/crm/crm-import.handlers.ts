import { Injectable } from "@nestjs/common";
import { CrmImportBatchSchema, CrmImportExpirationSchema } from "@corely/contracts";
import { CrmImportRunnerService, CrmImportService } from "../../../../crm/public";
import type { EventHandler, OutboxEvent } from "../outbox/event-handler.interface";
class InvalidImportDelivery extends Error {
  readonly permanent = true;
}
@Injectable()
export class CrmImportBatchHandler implements EventHandler {
  readonly eventType = "crm.import.batch";
  constructor(private readonly runner: CrmImportRunnerService) {}
  async handle(event: OutboxEvent) {
    const parsed = CrmImportBatchSchema.safeParse(event.payload);
    if (!event.tenantId || !parsed.success) {
      throw new InvalidImportDelivery("Invalid import batch");
    }
    await this.runner.run(event.tenantId, parsed.data);
  }
}
@Injectable()
export class CrmImportExpirationHandler implements EventHandler {
  readonly eventType = "crm.import.expire";
  constructor(private readonly imports: CrmImportService) {}
  async handle(event: OutboxEvent) {
    const parsed = CrmImportExpirationSchema.safeParse(event.payload);
    if (!event.tenantId || !parsed.success) {
      throw new InvalidImportDelivery("Invalid import expiration");
    }
    await this.imports.expire(event.tenantId, parsed.data.workspaceId, parsed.data.jobId);
  }
}
