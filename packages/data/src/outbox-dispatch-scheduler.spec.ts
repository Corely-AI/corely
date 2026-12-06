import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scheduleOutboxDispatch } from "./outbox-dispatch-scheduler";

const { getQueue, createTask } = vi.hoisted(() => ({
  getQueue: vi.fn().mockResolvedValue({}),
  createTask: vi.fn().mockResolvedValue({}),
}));
vi.mock("@google-cloud/tasks", () => ({
  CloudTasksClient: class {
    getQueue = getQueue;
    createTask = createTask;
    queuePath(_project: string, _region: string, queue: string) {
      return "queues/" + queue;
    }
    locationPath() {
      return "locations/test";
    }
  },
}));

const now = new Date("2026-12-06T09:00:00.000Z");

describe("outbox Cloud Tasks wakeups", () => {
  beforeEach(() => {
    vi.stubEnv("OUTBOX_DISPATCH_DRIVER", "cloudtasks");
    vi.stubEnv("GCP_PROJECT_ID", "test-project");
    vi.stubEnv("GCP_LOCATION", "test-location");
    vi.stubEnv("CLOUD_TASKS_QUEUE_NAME", "existing-queue");
    vi.stubEnv("API_BASE_URL", "https://api.example.test");
    vi.stubEnv("WORKER_API_SERVICE_TOKEN", "test-worker-token");
    vi.stubEnv("INTERNAL_WORKER_KEY", "test-worker-key");
    vi.stubEnv("OUTBOX_DISPATCH_DELAY_MS", "3000");
    vi.stubEnv("OUTBOX_DISPATCH_BUCKET_MS", "5000");
    vi.useFakeTimers();
    vi.setSystemTime(now);
    createTask.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("uses the existing queue and only drains work after the bucket is due", async () => {
    await expect(scheduleOutboxDispatch({ outboxOnly: true })).resolves.toBe(true);
    await expect(
      scheduleOutboxDispatch({ outboxOnly: true, runAt: new Date(now.getTime() + 1_500) })
    ).resolves.toBe(true);

    const [[first], [second]] = createTask.mock.calls;
    expect(first).toMatchObject({
      parent: "queues/existing-queue",
      task: {
        scheduleTime: { seconds: now.getTime() / 1000 + 5, nanos: 0 },
        httpRequest: {
          url: "https://api.example.test/internal/background/outbox/drain",
          headers: { "x-service-token": "test-worker-token" },
        },
      },
    });
    expect(first.task.name).toBe(second.task.name);
    expect(first.task.httpRequest.headers).not.toHaveProperty("x-worker-key");
  });

  it("authenticates with the worker key when a service token is unavailable", async () => {
    vi.stubEnv("WORKER_API_SERVICE_TOKEN", "");
    await expect(scheduleOutboxDispatch({ outboxOnly: true })).resolves.toBe(true);
    expect(createTask.mock.calls[0][0].task.httpRequest.headers).toEqual({
      "Content-Type": "application/json",
      "x-worker-key": "test-worker-key",
    });
  });

  it("checkpoints a far-future deadline and schedules the remaining delay when it enters the horizon", async () => {
    const due = new Date(now.getTime() + 35 * 24 * 60 * 60_000);
    await scheduleOutboxDispatch({ outboxOnly: true, runAt: due });
    const first = createTask.mock.calls[0][0].task;
    expect(first.scheduleTime.seconds).toBe(now.getTime() / 1000 + 6 * 24 * 60 * 60 + 10);
    const checkpoint = JSON.parse(first.httpRequest.body.toString("utf8"));
    expect(checkpoint).toEqual({ wakeAt: due.toISOString() });

    vi.setSystemTime(new Date(first.scheduleTime.seconds * 1000));
    await scheduleOutboxDispatch({ outboxOnly: true, runAt: new Date(checkpoint.wakeAt) });
    const second = createTask.mock.calls[1][0].task;
    expect(second.name).not.toBe(first.name);
    expect(second.scheduleTime.seconds).toBe(due.getTime() / 1000 + 5);
    expect(JSON.parse(second.httpRequest.body.toString("utf8"))).toEqual({});
  });

  it("leaves durable work recoverable when Cloud Tasks cannot accept a wakeup", async () => {
    createTask.mockRejectedValueOnce(new Error("intentional fixture failure"));
    await expect(scheduleOutboxDispatch({ outboxOnly: true })).resolves.toBe(false);
  });

  it("keeps local scheduling enabled without sending Google requests", async () => {
    vi.stubEnv("OUTBOX_DISPATCH_DRIVER", "disabled");
    await expect(scheduleOutboxDispatch({ outboxOnly: true })).resolves.toBe(false);
    expect(createTask).not.toHaveBeenCalled();
  });
});
