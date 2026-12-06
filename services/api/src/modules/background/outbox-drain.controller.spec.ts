import { EnvService } from "@corely/config";
import { OutboxRepository } from "@corely/data";
import { Test } from "@nestjs/testing";
import { BackgroundInternalGuard } from "./background-internal.guard";
import { OutboxPollerService } from "./runtime/modules/outbox/outbox-poller.service";
import { describe, expect, it, vi } from "vitest";
import { mock } from "vitest-mock-extended";
import { OutboxDrainController } from "./outbox-drain.controller";

vi.mock("@corely/data", () => ({
  OutboxRepository: class {},
  scheduleOutboxDispatch: vi.fn(),
}));
vi.mock("./runtime/modules/outbox/outbox-poller.service", () => ({
  OutboxPollerService: class {},
}));

describe("outbox drain", () => {
  type Deps = ConstructorParameters<typeof OutboxDrainController>;

  it("keeps the existing cron runners out of an authenticated, bounded drain", async () => {
    const poller = mock<Deps[1]>();
    const repository = mock<Deps[2]>();
    const stats = {
      processedCount: 1,
      updatedCount: 1,
      skippedCount: 0,
      errorCount: 0,
      durationMs: 1,
    };
    poller.run.mockResolvedValue(stats);
    repository.nextPendingAt.mockResolvedValue(null);
    const testModule = await Test.createTestingModule({
      controllers: [OutboxDrainController],
      providers: [
        BackgroundInternalGuard,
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
    expect(repository.nextPendingAt).toHaveBeenCalledTimes(1);
  });

  it("fails closed when the worker secret is missing", async () => {
    vi.stubEnv("INTERNAL_WORKER_KEY", "");
    try {
      const poller = mock<Deps[1]>();
      const controller = new OutboxDrainController(
        mock<Deps[0]>({ WORKER_API_SERVICE_TOKEN: "" }),
        poller,
        mock<Deps[2]>()
      );
      await expect(controller.drain({})).rejects.toMatchObject({ status: 401 });
      expect(poller.run).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
