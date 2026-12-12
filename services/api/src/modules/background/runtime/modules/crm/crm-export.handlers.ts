import { Injectable } from "@nestjs/common";
import {
  CrmExportDeliverySchema,
  CrmExportExpirationSchema,
  CrmExportFactSchema,
} from "@corely/contracts";
import { CrmExportRunnerService, CrmExportService } from "../../../../crm/public";
import type { EventHandler, OutboxEvent } from "../outbox/event-handler.interface";
class InvalidExportDelivery extends Error {
  readonly permanent = true;
}
@Injectable()
export class CrmExportRequestedHandler implements EventHandler {
  readonly eventType = "crm.export.requested";
  constructor(private readonly runner: CrmExportRunnerService) {}
  async handle(event: OutboxEvent) {
    const parsed = CrmExportDeliverySchema.safeParse(event.payload);
    if (!event.tenantId || !parsed.success) {
      throw new InvalidExportDelivery("Invalid export delivery");
    }
    const { workspaceId, jobId, version } = parsed.data;
    await this.runner.run(event.tenantId, { workspaceId, jobId, version });
  }
}
@Injectable()
export class CrmExportExpirationHandler implements EventHandler {
  readonly eventType = "crm.export.expire";
  constructor(private readonly exports: CrmExportService) {}
  async handle(event: OutboxEvent) {
    const parsed = CrmExportExpirationSchema.safeParse(event.payload);
    if (!event.tenantId || !parsed.success) {
      throw new InvalidExportDelivery("Invalid export expiration");
    }
    await this.exports.expire(event.tenantId, parsed.data.workspaceId, parsed.data.jobId);
  }
}
@Injectable()
export class CrmExportCleanupHandler implements EventHandler {
  readonly eventType = "crm.export.cleanup";
  constructor(private readonly exports: CrmExportService) {}
  async handle(event: OutboxEvent) {
    const parsed = CrmExportExpirationSchema.safeParse(event.payload);
    if (!event.tenantId || !parsed.success) {
      throw new InvalidExportDelivery("Invalid export cleanup");
    }
    await this.exports.cleanup(event.tenantId, parsed.data.workspaceId, parsed.data.jobId);
  }
}
const factTypes = [
  "created",
  "retried",
  "completed",
  "canceled",
  "blocked",
  "expired",
  "downloaded",
] as const;
class RecordedExportFact implements EventHandler {
  readonly eventType: string;
  constructor(action: (typeof factTypes)[number]) {
    this.eventType = "crm.export." + action;
  }
  async handle(event: OutboxEvent) {
    if (
      !event.tenantId ||
      event.eventType !== this.eventType ||
      !CrmExportFactSchema.safeParse(event.payload).success
    ) {
      throw new InvalidExportDelivery("Invalid export lifecycle fact");
    }
    // Acknowledge recorded facts; no external message or implicit workflow execution.
  }
}
export const createCrmExportRecordedHandlers = (): EventHandler[] =>
  factTypes.map((action) => new RecordedExportFact(action));
