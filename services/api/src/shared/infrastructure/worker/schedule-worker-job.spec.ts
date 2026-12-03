import { afterEach, expect, it, vi } from "vitest";
import { scheduleWorkerJob } from "./schedule-worker-job";

const { createTask } = vi.hoisted(() => ({
  createTask: vi.fn().mockResolvedValue([{ name: "task" }]),
}));
vi.mock("@google-cloud/tasks", () => ({
  CloudTasksClient: class {
    createTask = createTask;
    queuePath() {
      return "test/queue";
    }
    locationPath() {
      return "test/location";
    }
    async getQueue() {}
  },
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
it("routes long-delay checkpoints and supplies tenant headers on both scheduled deliveries", async () => {
  vi.stubEnv("JOB_SCHEDULER_DRIVER", "cloudtasks");
  vi.stubEnv("GCP_PROJECT_ID", "test-project");
  vi.stubEnv("GCP_LOCATION", "test-location");
  vi.stubEnv("CLOUD_TASKS_QUEUE_NAME", "test-queue");
  vi.stubEnv("API_BASE_URL", "https://api.example.test");
  vi.stubEnv("CLOUD_TASKS_INVOKER_SERVICE_ACCOUNT_EMAIL", "");
  vi.stubEnv("WORKER_API_SERVICE_TOKEN", "test-service-token");
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-03-01T10:00:00.000Z"));
  const payload = { tenantId: "tenant-1", enrollmentId: "enrollment-1", stepId: "step-1" };
  for (const [runAt, suffix] of [
    ["2026-03-15T10:00:00.000Z", "execute-step"],
    ["2026-04-15T10:00:00.000Z", "execute-step-checkpoint"],
  ]) {
    expect(
      await scheduleWorkerJob({
        jobName: "crm.sequence.executeStep",
        payload,
        runAt: new Date(runAt),
        idempotencyKey: runAt,
      })
    ).toMatchObject({ scheduled: true });
    expect(createTask).toHaveBeenLastCalledWith(
      expect.objectContaining({
        task: expect.objectContaining({
          httpRequest: expect.objectContaining({
            url: "https://api.example.test/internal/crm/sequences/" + suffix,
            headers: expect.objectContaining({ "x-tenant-id": "tenant-1" }),
          }),
        }),
      })
    );
  }
});
