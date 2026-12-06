import { EnvService } from "@corely/config";
import {
  BadRequestException,
  Body,
  Controller,
  Post,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { z } from "zod";
import { BackgroundInternalGuard } from "./background-internal.guard";
import { DrainOutboxUseCase } from "./application/drain-outbox.usecase";

const drainInput = z.object({
  limit: z.number().int().min(1).max(100).default(50),
  wakeAt: z.string().datetime().optional(),
});

@Controller("internal/background/outbox")
@UseGuards(BackgroundInternalGuard)
export class OutboxDrainController {
  constructor(
    private readonly env: EnvService,
    private readonly useCase: DrainOutboxUseCase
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
    const report = await this.useCase.execute(
      input.data.limit,
      input.data.wakeAt ? new Date(input.data.wakeAt) : undefined
    );
    if (!report) {
      throw new ServiceUnavailableException("Could not schedule the next outbox wakeup");
    }
    return report;
  }
}
