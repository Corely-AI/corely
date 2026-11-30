import {
  DAILY_WORK_LOOKUP_TOOL,
  DailyWorkToolInputSchema,
  DailyWorkToolResultSchema,
} from "@corely/contracts";
import { ForbiddenError } from "@corely/kernel";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import {
  INVALID_PARAMS,
  ProtocolError,
  Server,
  createMcpHandler,
} from "@modelcontextprotocol/server";
import type { EmployeeTasksUseCase } from "../../../tasks/public";
import type {
  FinanceMcpActor,
  FinanceMcpCaller,
  FinanceMcpService,
} from "../../../mcp-finance/public";

export const REMOTE_MCP_PROTOCOL_VERSION = "2026-07-28";
export const REMOTE_MCP_BODY_LIMIT = 8 * 1024;
export const REMOTE_MCP_DRAFT_BODY_LIMIT = 64 * 1024;
export const REMOTE_MCP_METHODS = ["server/discover", "ping", "tools/list", "tools/call"] as const;
export type RemoteMcpOutcome = "success" | "denied" | "invalid" | "error";

type TasksLookup = Pick<EmployeeTasksUseCase, "authorizeToolLookup" | "lookupForTool">;
type RemoteTools = {
  tasksAllowed: boolean;
  bodyLimit: number;
  finance?: Pick<FinanceMcpService, "discover" | "call">;
  caller: Extract<FinanceMcpCaller, { transport: "remote" }>;
};

function isDenied(error: unknown): boolean {
  return error instanceof ForbiddenException || error instanceof ForbiddenError;
}

export function createRemoteMcpServer(
  tasks: TasksLookup,
  context: FinanceMcpActor,
  recordOutcome: (outcome: RemoteMcpOutcome) => void,
  access: RemoteTools
) {
  return createMcpHandler(
    () => {
      const server = new Server(
        { name: "corely-daily-work", version: "1.0.0" },
        { capabilities: { tools: {} }, supportedProtocolVersions: [REMOTE_MCP_PROTOCOL_VERSION] }
      );
      server.setRequestHandler("tools/list", async () => {
        let tasksVisible = access.tasksAllowed;
        if (tasksVisible) {
          try {
            await tasks.authorizeToolLookup(context);
          } catch (error) {
            if (!isDenied(error)) {
              recordOutcome("error");
              throw new Error("Daily Work lookup is unavailable");
            }
            recordOutcome("denied");
            tasksVisible = false;
          }
        }
        const finance = access.finance
          ? (await access.finance.discover(context, access.caller)).descriptors
          : [];
        return {
          tools: [
            ...(tasksVisible
              ? [
                  {
                    ...DAILY_WORK_LOOKUP_TOOL,
                    annotations: {
                      readOnlyHint: true,
                      destructiveHint: false,
                      idempotentHint: true,
                      openWorldHint: false,
                    },
                  },
                ]
              : []),
            ...finance.map(({ name, description, inputSchema, readOnly }) => ({
              name,
              description,
              inputSchema: { ...inputSchema, type: "object" as const },
              annotations: {
                readOnlyHint: readOnly,
                destructiveHint: false,
                idempotentHint: readOnly,
                openWorldHint: false,
              },
            })),
          ],
        };
      });
      server.setRequestHandler("tools/call", async ({ params }) => {
        if (params.name !== DAILY_WORK_LOOKUP_TOOL.name) {
          if (!access.finance) {
            recordOutcome("denied");
            throw new ProtocolError(INVALID_PARAMS, "Tool unavailable");
          }
          try {
            const result = await access.finance.call(
              params.name,
              params.arguments ?? {},
              context,
              access.caller
            );
            return {
              structuredContent: result,
              content: [{ type: "text", text: JSON.stringify(result) }],
            };
          } catch (error) {
            if (error instanceof NotFoundException || isDenied(error)) {
              recordOutcome("denied");
              throw new ProtocolError(INVALID_PARAMS, "Tool unavailable");
            }
            const invalid =
              error instanceof BadRequestException || error instanceof ConflictException;
            recordOutcome(invalid ? "invalid" : "error");
            return {
              isError: true,
              content: [
                {
                  type: "text",
                  text: invalid
                    ? "Invalid or stale finance draft request"
                    : "Finance tool unavailable",
                },
              ],
            };
          }
        }
        if (!access.tasksAllowed) {
          recordOutcome("denied");
          throw new ProtocolError(INVALID_PARAMS, "Tool unavailable");
        }
        const input = DailyWorkToolInputSchema.safeParse(params.arguments ?? {});
        if (!input.success) {
          recordOutcome("invalid");
          return { isError: true, content: [{ type: "text", text: "Invalid Daily Work filter" }] };
        }
        try {
          const result = DailyWorkToolResultSchema.parse(
            await tasks.lookupForTool(input.data, context)
          );
          return {
            structuredContent: result,
            content: [{ type: "text", text: JSON.stringify(result) }],
          };
        } catch (error) {
          const denied = isDenied(error);
          recordOutcome(denied ? "denied" : "error");
          const text = denied
            ? "Daily Work lookup is not available to this connection"
            : "Daily Work lookup is unavailable";
          return { isError: true, content: [{ type: "text", text }] };
        }
      });
      return server;
    },
    { legacy: "reject", maxRequestBodySize: access.bodyLimit }
  );
}
