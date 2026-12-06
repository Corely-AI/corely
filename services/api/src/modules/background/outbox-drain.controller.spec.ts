import { EnvService } from "@corely/config";
import {
  OutboxRepository,
  isCloudTasksOutboxDispatchEnabled,
  scheduleOutboxDispatch,
} from "@corely/data";
import { Test } from "@nestjs/testing";
import { BackgroundInternalGuard } from "./background-internal.guard";
import { OutboxPollerService } from "./runtime/modules/outbox/outbox-poller.service";
import { describe, expect, it, vi } from "vitest";
import { mock } from "vitest-mock-extended";
import { OutboxDrainController } from "./outbox-drain.controller";
import { DrainOutboxUseCase } from "./application/drain-outbox.usecase";

vi.mock("@corely/data", () => ({
  OutboxRepository: class {},
  scheduleOutboxDispatch: vi.fn(),
  isCloudTasksOutboxDispatchEnabled: vi.fn(),
}));
vi.mock("./runtime/modules/outbox/outbox-poller.service", () => ({
  OutboxPollerService: class {},
}));

describe("outbox drain", () => {
  type Deps = ConstructorParameters<typeof DrainOutboxUseCase>;

  it("keeps the existing cron runners out of an authenticated, bounded drain", async () => {
    vi.mocked(isCloudTasksOutboxDispatchEnabled).mockReturnValue(false);
    const poller = mock<Deps[0]>();
    const repository = mock<Deps[1]>();
    const stats = {
      processedCount: 1,
      updatedCount: 1,
      skippedCount: 0,
      errorCount: 0,
      durationMs: 1,
    };
    poller.run.mockResolvedValue(stats);
    const testModule = await Test.createTestingModule({
      controllers: [OutboxDrainController],
      providers: [
        BackgroundInternalGuard,
        DrainOutboxUseCase,
        { provide: EnvService, useValue: { WORKER_API_SERVICE_TOKEN: "test-token" } },
        { provide: OutboxPollerService, useValue: poller },
        { provide: OutboxRepository, useValue: repository },
      ],
    }).compile();
    const app = testModule.createNestApplication();
    await app.listen(0, "127.0.0.1");
    try {
      const url = (await app.getUrl()) + "/internal/background/outbox/drain";
      const invalid = await fetch(url, { method: "POST" });
      expect(invalid.status).toBe(401);
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-service-token": "test-token" },
        body: JSON.stringify({ limit: 3 }),
      });
      expect(response.status).toBe(201);
      await expect(response.json()).resolves.toEqual(stats);
    } finally {
      await app.close();
    }
    expect(poller.run).toHaveBeenCalledWith(
      expect.objectContaining({
        budgets: expect.objectContaining({ perRunnerMaxItems: 3 }),
      })
    );
    expect(repository.nextClaimableAt).not.toHaveBeenCalled();
  });

  it("rearms a future claim and returns a retryable response if Cloud Tasks is unavailable", async () => {
    vi.mocked(isCloudTasksOutboxDispatchEnabled).mockReturnValue(true);
    const poller = mock<Deps[0]>();
    const repository = mock<Deps[1]>();
    const lease = new Date(Date.now() + 60_000);
    const report = {
      processedCount: 0,
      updatedCount: 0,
      skippedCount: 0,
      errorCount: 0,
      durationMs: 1,
    };
    poller.run.mockResolvedValue(report);
    repository.nextClaimableAt.mockResolvedValue(lease);
    vi.mocked(scheduleOutboxDispatch).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const controller = new OutboxDrainController(
      mock<EnvService>({ WORKER_API_SERVICE_TOKEN: "test-token" }),
      new DrainOutboxUseCase(poller, repository)
    );
    await expect(controller.drain({})).rejects.toMatchObject({ status: 503 });
    expect(scheduleOutboxDispatch).toHaveBeenLastCalledWith({ outboxOnly: true, runAt: lease });
    await expect(controller.drain({})).resolves.toEqual(report);
  });

  it("fails closed when the worker secret is missing", async () => {
    vi.stubEnv("INTERNAL_WORKER_KEY", "");
    try {
      const useCase = mock<DrainOutboxUseCase>();
      const controller = new OutboxDrainController(
        mock<EnvService>({ WORKER_API_SERVICE_TOKEN: "" }),
        useCase
      );
      await expect(controller.drain({})).rejects.toMatchObject({ status: 401 });
      expect(useCase.execute).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
