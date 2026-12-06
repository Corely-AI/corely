import {
  isCloudTasksOutboxDispatchEnabled,
  OutboxRepository,
  scheduleOutboxDispatch,
} from "@corely/data";
import { Injectable, Logger } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { OutboxPollerService } from "../runtime/modules/outbox/outbox-poller.service";

@Injectable()
export class DrainOutboxUseCase {
  private readonly logger = new Logger(DrainOutboxUseCase.name);

  constructor(
    private readonly outbox: OutboxPollerService,
    private readonly repository: OutboxRepository
  ) {}

  async execute(limit: number, wakeAt?: Date) {
    const startedAt = new Date();
    if (wakeAt && wakeAt > startedAt) {
      return (await scheduleOutboxDispatch({ outboxOnly: true, runAt: wakeAt }))
        ? { rescheduled: true }
        : null;
    }

    const report = await this.outbox.run({
      runId: `outbox-drain-${randomUUID()}`,
      startedAt,
      budgets: {
        overallMaxMs: 120_000,
        perRunnerMaxMs: 120_000,
        perRunnerMaxItems: limit,
      },
      logger: this.logger,
    });
    if (isCloudTasksOutboxDispatchEnabled()) {
      const next = await this.repository.nextClaimableAt();
      if (next && !(await scheduleOutboxDispatch({ outboxOnly: true, runAt: next }))) {
        return null;
      }
    }
    return report;
  }
}
