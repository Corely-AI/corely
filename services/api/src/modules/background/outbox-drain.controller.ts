import { EnvService } from "@corely/config";
import { OutboxRepository, scheduleOutboxDispatch } from "@corely/data";
import {
  BadRequestException,
  Body,
  Controller,
  Logger,
  Post,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { BackgroundInternalGuard } from "./background-internal.guard";
import { OutboxPollerService } from "./runtime/modules/outbox/outbox-poller.service";

const drainInput = z.object({
  limit: z.number().int().min(1).max(100).default(50),
  wakeAt: z.string().datetime().optional(),
});

@Controller("internal/background/outbox")
@UseGuards(BackgroundInternalGuard)
export class OutboxDrainController {
  private readonly logger = new Logger(OutboxDrainController.name);

  constructor(
    private readonly env: EnvService,
    private readonly outbox: OutboxPollerService,
    private readonly repository: OutboxRepository
  ) {}

  @Post("drain")
  async drain(@Body() body: unknown) {
    if (!this.env.WORKER_API_SERVICE_TOKEN && !process.env.INTERNAL_WORKER_KEY) {
      throw new UnauthorizedException("Background service credentials are required");
    }
    const input = drainInput.safeParse(body ?? {});
    if (!input.success) {
      throw new BadRequestException("Invalid outbox drain request");
    }
    const startedAt = new Date();
    const wakeAt = input.data.wakeAt ? new Date(input.data.wakeAt) : null;
    if (wakeAt && wakeAt > startedAt) {
      if (!(await scheduleOutboxDispatch({ outboxOnly: true, runAt: wakeAt }))) {
        throw new ServiceUnavailableException("Could not schedule the next outbox wakeup");
      }
      return { rescheduled: true };
    }

    const report = await this.outbox.run({
      runId: `outbox-drain-${randomUUID()}`,
      startedAt,
      budgets: {
        overallMaxMs: 120_000,
        perRunnerMaxMs: 120_000,
        perRunnerMaxItems: input.data.limit,
      },
      logger: this.logger,
    });
    const now = new Date();
    const next = await this.repository.nextPendingAt();
    if (next && (next <= now || report.errorCount > 0)) {
      // The local catch-up command can recover these rows when Cloud Tasks is disabled.
      await scheduleOutboxDispatch({ outboxOnly: true, runAt: next });
    }
    return report;
  }
}
