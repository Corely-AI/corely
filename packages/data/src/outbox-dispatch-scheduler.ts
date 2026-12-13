import { createHash } from "node:crypto";
import { CloudTasksClient } from "@google-cloud/tasks";
import { Logger } from "@nestjs/common";

export type OutboxDispatchInput = {
  runAt?: Date | undefined;
  outboxOnly?: boolean;
};

const DEFAULT_DELAY_MS = 3_000;
const DEFAULT_BUCKET_MS = 5_000;
const DEFAULT_ENDPOINT_PATH = "/internal/background/outbox/run";
const OUTBOX_ONLY_PATH = "/internal/background/outbox/drain";
const SCHEDULE_HORIZON_MS = 29 * 24 * 60 * 60 * 1_000;
const REQUEST_TIMEOUT_MS = 2_000;
const logger = new Logger("OutboxDispatchScheduler");

let client: CloudTasksClient | null = null;
let queueInitPromise: Promise<void> | null = null;

export async function scheduleOutboxDispatch(input: OutboxDispatchInput = {}): Promise<boolean> {
  if (!isCloudTasksOutboxDispatchEnabled()) {
    return false;
  }

  try {
    const config = readConfig();
    if (!config) {
      logger.warn("Cloud Tasks outbox dispatch configuration is incomplete");
      return false;
    }

    const now = Date.now();
    const requestedAt = input.runAt?.getTime() ?? now;
    const dispatchDelayMs = readPositiveInt(process.env.OUTBOX_DISPATCH_DELAY_MS, DEFAULT_DELAY_MS);
    const bucketMs = input.outboxOnly ? Math.min(60_000, config.bucketMs) : config.bucketMs;
    const runAt = Math.max(now, requestedAt) + dispatchDelayMs;
    // Round up dedicated wakes so a shared bucket cannot miss work due later in that bucket.
    const desiredAt = input.outboxOnly ? Math.ceil(runAt / bucketMs) * bucketMs : runAt;
    const checkpoint = input.outboxOnly && desiredAt > now + SCHEDULE_HORIZON_MS;
    const deliveryAt = checkpoint
      ? Math.min(
          Math.floor((now + SCHEDULE_HORIZON_MS) / bucketMs) * bucketMs,
          desiredAt - SCHEDULE_HORIZON_MS + bucketMs
        )
      : desiredAt;

    const path = input.outboxOnly ? OUTBOX_ONLY_PATH : DEFAULT_ENDPOINT_PATH;
    const targetUrl = new URL(path, ensureTrailingSlash(config.apiBaseUrl)).toString();
    const taskKey = input.outboxOnly
      ? JSON.stringify([path, deliveryAt, checkpoint ? desiredAt : null])
      : `outbox:${Math.floor(deliveryAt / bucketMs)}`;
    const taskId = createHash("sha256").update(taskKey).digest("hex").slice(0, 32);
    const task: Parameters<CloudTasksClient["createTask"]>[0]["task"] = {
      name: `${config.queuePath}/tasks/outbox-dispatch-${taskId}`,
      httpRequest: {
        httpMethod: "POST",
        url: targetUrl,
        headers: {
          "Content-Type": "application/json",
          ...(config.serviceToken
            ? { "x-service-token": config.serviceToken }
            : config.workerKey
              ? { "x-worker-key": config.workerKey }
              : {}),
        },
        body: Buffer.from(
          JSON.stringify(checkpoint ? { wakeAt: new Date(requestedAt).toISOString() } : {})
        ),
        ...(config.serviceAccountEmail
          ? {
              oidcToken: {
                serviceAccountEmail: config.serviceAccountEmail,
                audience: new URL(targetUrl).origin,
              },
            }
          : {}),
      },
      scheduleTime: {
        seconds: Math.floor(deliveryAt / 1000),
        nanos: (deliveryAt % 1000) * 1_000_000,
      },
    };

    const tasksClient = getClient();
    await ensureQueue(tasksClient, config);
    await tasksClient.createTask(
      { parent: config.queuePath, task },
      { timeout: REQUEST_TIMEOUT_MS }
    );
    return true;
  } catch (error) {
    if (isAlreadyExistsError(error)) {
      return true;
    }
    logger.warn("Cloud Tasks outbox wakeup failed; pending work remains in PostgreSQL");
    return false;
  }
}

export function isCloudTasksOutboxDispatchEnabled(): boolean {
  return (
    (process.env.OUTBOX_DISPATCH_DRIVER ??
      process.env.OUTBOX_DELIVERY_DRIVER ??
      process.env.JOB_SCHEDULER_DRIVER ??
      "disabled") === "cloudtasks"
  );
}

function readConfig(): {
  apiBaseUrl: string;
  queuePath: string;
  serviceAccountEmail?: string;
  serviceToken?: string;
  workerKey?: string;
  bucketMs: number;
  locationPath: string;
  queueName: string;
  projectId: string;
  location: string;
} | null {
  const projectId = process.env.GCP_PROJECT_ID ?? process.env.GOOGLE_CLOUD_PROJECT;
  const location = process.env.GCP_LOCATION;
  const queueName = process.env.CLOUD_TASKS_QUEUE_NAME;
  const apiBaseUrl = process.env.API_BASE_URL ?? process.env.INTERNAL_API_URL;

  if (!projectId || !location || !queueName || !apiBaseUrl) {
    return null;
  }

  const tasksClient = getClient();
  const serviceAccountEmail = process.env.CLOUD_TASKS_INVOKER_SERVICE_ACCOUNT_EMAIL;
  const serviceToken = process.env.WORKER_API_SERVICE_TOKEN;
  const workerKey = process.env.INTERNAL_WORKER_KEY;

  return {
    apiBaseUrl,
    queuePath: tasksClient.queuePath(projectId, location, queueName),
    locationPath: tasksClient.locationPath(projectId, location),
    bucketMs: readPositiveInt(process.env.OUTBOX_DISPATCH_BUCKET_MS, DEFAULT_BUCKET_MS),
    queueName,
    projectId,
    location,
    ...(serviceAccountEmail ? { serviceAccountEmail } : {}),
    ...(serviceToken ? { serviceToken } : {}),
    ...(workerKey ? { workerKey } : {}),
  };
}

function getClient(): CloudTasksClient {
  if (!client) {
    client = new CloudTasksClient();
  }
  return client;
}

async function ensureQueue(
  tasksClient: CloudTasksClient,
  config: {
    queuePath: string;
    locationPath: string;
    queueName: string;
  }
): Promise<void> {
  if (!queueInitPromise) {
    queueInitPromise = (async () => {
      try {
        await tasksClient.getQueue({ name: config.queuePath }, { timeout: REQUEST_TIMEOUT_MS });
      } catch (error) {
        if (!isNotFoundError(error)) {
          throw error;
        }
        await tasksClient.createQueue(
          { parent: config.locationPath, queue: { name: config.queuePath } },
          { timeout: REQUEST_TIMEOUT_MS }
        );
      }
    })().catch((error) => {
      queueInitPromise = null;
      throw error;
    });
  }

  await queueInitPromise;
}

function readPositiveInt(raw: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function ensureTrailingSlash(value: string): string {
  return value.endsWith("/") ? value : `${value}/`;
}

function isAlreadyExistsError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "number" &&
    (error as { code: number }).code === 6
  );
}

function isNotFoundError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "number" &&
    (error as { code: number }).code === 5
  );
}
