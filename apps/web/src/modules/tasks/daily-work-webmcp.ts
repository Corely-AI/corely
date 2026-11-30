import {
  DAILY_WORK_LOOKUP_TOOL,
  DailyWorkToolAccessSchema,
  DailyWorkToolInputSchema,
  DailyWorkToolResultSchema,
  type DailyWorkToolInput,
  type DailyWorkToolResult,
} from "@corely/contracts";
import { apiClient } from "@corely/web-shared/lib/api-client";

const LOOKUP_PATH = "/tasks/tool-lookup";
const REQUEST_TIMEOUT_MS = 10_000;

type BrowserTool = {
  name: string;
  title: string;
  description: string;
  inputSchema: object;
  annotations: { readOnlyHint: true; untrustedContentHint: true };
  execute(input: unknown, options?: { signal: AbortSignal }): Promise<DailyWorkToolResult>;
};

export type BrowserModelContext = {
  registerTool(tool: BrowserTool, options: { signal: AbortSignal }): Promise<void> | void;
};

export function getDailyWorkModelContext(): BrowserModelContext | undefined {
  const context = (document as Document & { modelContext?: BrowserModelContext }).modelContext;
  return typeof context?.registerTool === "function" ? context : undefined;
}

export function createDailyWorkWebMcpClient(
  workspaceId: string,
  api: Pick<typeof apiClient, "request"> = apiClient
) {
  function request(path: string, signal: AbortSignal, input?: DailyWorkToolInput) {
    signal.throwIfAborted();
    return api.request<unknown>(
      path,
      {
        method: input === undefined ? "GET" : "POST",
        headers: {
          "X-Workspace-Id": workspaceId,
          ...(input === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: input === undefined ? undefined : JSON.stringify(input),
      },
      {
        // Pin the authorized page workspace instead of reading mutable storage mid-request.
        workspaceScope: "none",
        signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      }
    );
  }

  return {
    async isAllowed(signal: AbortSignal) {
      const result = DailyWorkToolAccessSchema.parse(
        await request(LOOKUP_PATH + "/access", signal)
      );
      signal.throwIfAborted();
      return result.allowed;
    },
    async list(input: DailyWorkToolInput, signal: AbortSignal) {
      return DailyWorkToolResultSchema.parse(await request(LOOKUP_PATH, signal, input));
    },
  };
}

export type DailyWorkWebMcpClient = ReturnType<typeof createDailyWorkWebMcpClient>;

export async function registerDailyWorkTool({
  context,
  title,
  client,
  signal,
  onAccessLost,
}: {
  context: BrowserModelContext;
  title: string;
  client: DailyWorkWebMcpClient;
  signal: AbortSignal;
  onAccessLost: () => void;
}) {
  signal.throwIfAborted();
  await context.registerTool(
    {
      ...DAILY_WORK_LOOKUP_TOOL,
      title,
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      async execute(input, options) {
        const invocationSignal = options?.signal
          ? AbortSignal.any([signal, options.signal])
          : signal;
        invocationSignal.throwIfAborted();
        const parsed = DailyWorkToolInputSchema.safeParse(input);
        if (!parsed.success) {
          throw new Error("Invalid Daily Work filters.");
        }

        try {
          const result = await client.list(parsed.data, invocationSignal);
          // Chrome can leave executions running after unregistering their tool.
          invocationSignal.throwIfAborted();
          return result;
        } catch (error) {
          invocationSignal.throwIfAborted();
          if (
            typeof error === "object" &&
            error !== null &&
            "status" in error &&
            (error.status === 401 || error.status === 403 || error.status === 404)
          ) {
            onAccessLost();
          }
          throw new Error("Daily Work lookup is unavailable.");
        }
      },
    },
    { signal }
  );
  signal.throwIfAborted();
}
