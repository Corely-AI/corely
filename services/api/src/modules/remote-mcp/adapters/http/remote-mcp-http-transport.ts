import { createHash, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { EnvService } from "@corely/config";
import { remoteMcpTasksScope } from "@corely/contracts";
import { PrismaExtKvAdapter } from "@corely/data";
import {
  Inject,
  Injectable,
  Logger,
  Optional,
  UnauthorizedException,
  type INestApplication,
} from "@nestjs/common";
import { raw, type NextFunction, type Request, type Response } from "express";
import { RemoteMcpIdentity } from "../../../identity/public";
import { FinanceMcpService } from "../../../mcp-finance/public";
import { EmployeeTasksUseCase } from "../../../tasks/public";
import {
  createRemoteMcpServer,
  REMOTE_MCP_BODY_LIMIT,
  REMOTE_MCP_DRAFT_BODY_LIMIT,
  REMOTE_MCP_METHODS,
  type RemoteMcpOutcome,
} from "./remote-mcp-server";

const MCP_PATH = "/mcp";
const REQUEST_TIMEOUT_MS = 5_000;
const RATE_WINDOW_MS = 60_000;
const REQUESTS_PER_WINDOW = 30;
const REQUESTS_IN_FLIGHT = 16;
const PROTOCOL_HEADERS = [
  "accept",
  "content-type",
  "mcp-protocol-version",
  "mcp-method",
  "mcp-name",
];
const parseBody = raw({ type: "application/json", inflate: false, limit: REMOTE_MCP_BODY_LIMIT });
const parseDraftBody = raw({
  type: "application/json",
  inflate: false,
  limit: REMOTE_MCP_DRAFT_BODY_LIMIT,
});

class McpHttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

@Injectable()
export class RemoteMcpHttpTransport {
  private readonly logger = new Logger(RemoteMcpHttpTransport.name);
  private inFlight = 0;

  constructor(
    @Inject(EnvService)
    private readonly env: EnvService,
    @Inject(RemoteMcpIdentity)
    private readonly identity: RemoteMcpIdentity,
    @Inject(EmployeeTasksUseCase)
    private readonly tasks: EmployeeTasksUseCase,
    @Inject(PrismaExtKvAdapter)
    private readonly counters: Pick<PrismaExtKvAdapter, "claimFixedWindow">,
    @Optional()
    @Inject(FinanceMcpService)
    private readonly finance?: FinanceMcpService
  ) {}

  async handle(request: Request, response: Response): Promise<void> {
    response.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    if (!this.env.getValue("CORELY_REMOTE_MCP_TRANSPORT_ENABLED") || !this.identity.enabled()) {
      response.status(404).end();
      return;
    }

    const startedAt = performance.now();
    const controller = new AbortController();
    const methodHeader = request.get("mcp-method");
    const method = REMOTE_MCP_METHODS.find((allowed) => allowed === methodHeader);
    let outcome: RemoteMcpOutcome = "success";
    const recordOutcome = (value: RemoteMcpOutcome) => {
      outcome = value;
    };
    const timer = setTimeout(() => {
      controller.abort();
      if (!response.headersSent) {
        outcome = "error";
        response.set("Connection", "close");
        this.fail(response, 504, "MCP request timed out");
      }
    }, REQUEST_TIMEOUT_MS);
    response.once("close", () => {
      clearTimeout(timer);
      controller.abort();
      const status = response.writableFinished ? response.statusCode : 499;
      this.logger.log({
        event: "remote_mcp.request",
        method: method ?? "other",
        durationMs: Math.round(performance.now() - startedAt),
        status,
        outcome: status >= 500 || status === 499 ? "error" : outcome,
      });
    });

    try {
      const resource = new URL(this.identity.resource());
      const host = request.get("host")?.toLowerCase();
      const origin = request.get("origin");
      if (host !== resource.host || (origin !== undefined && origin !== resource.origin)) {
        throw new McpHttpError(403, "MCP origin rejected");
      }
      if (request.method !== "POST") {
        response.set("Allow", "POST");
        throw new McpHttpError(405, "MCP requires POST");
      }
      if (request.originalUrl !== MCP_PATH || request.get("mcp-session-id") !== undefined) {
        throw new McpHttpError(400, "Invalid stateless MCP request");
      }
      if (this.inFlight >= REQUESTS_IN_FLIGHT) {
        response.set("Retry-After", "1");
        throw new McpHttpError(503, "MCP is busy");
      }

      this.inFlight++;
      try {
        const principal = await this.identity.authenticate(request.get("authorization"));
        controller.signal.throwIfAborted();
        const allowed = await this.counters.claimFixedWindow(
          {
            tenantId: principal.tenantId,
            moduleId: "remote-mcp",
            scope: "request-rate",
            key: createHash("sha256").update(principal.userId).digest("hex"),
          },
          REQUESTS_PER_WINDOW,
          RATE_WINDOW_MS
        );
        controller.signal.throwIfAborted();
        if (!allowed) {
          response.set("Retry-After", String(RATE_WINDOW_MS / 1000));
          throw new McpHttpError(429, "MCP request limit exceeded");
        }
        if (methodHeader === "subscriptions/listen") {
          throw new McpHttpError(400, "MCP subscriptions are unavailable");
        }

        // Forward only the bounded body and protocol headers. Identity and
        // workspace come exclusively from the verified bearer grant.
        const canProposeDrafts =
          Boolean(this.finance) && principal.scopes.some((scope) => scope.endsWith(".write"));
        const body = await this.readBody(request, response, controller.signal, canProposeDrafts);
        const headers = new Headers();
        for (const name of PROTOCOL_HEADERS) {
          const value = request.get(name);
          if (value !== undefined) {
            headers.set(name, value);
          }
        }
        const actor = {
          tenantId: principal.tenantId,
          workspaceId: principal.workspaceId,
          userId: principal.userId,
          roles: principal.roleIds,
          correlationId: randomUUID(),
        };
        const handler = createRemoteMcpServer(this.tasks, actor, recordOutcome, {
          tasksAllowed: principal.scopes.includes(remoteMcpTasksScope),
          bodyLimit: canProposeDrafts ? REMOTE_MCP_DRAFT_BODY_LIMIT : REMOTE_MCP_BODY_LIMIT,
          finance: this.finance,
          caller: {
            transport: "remote",
            grantId: principal.grantId,
            scopes: principal.scopes,
          },
        });
        try {
          const result = await handler.fetch(
            new globalThis.Request(resource, {
              method: "POST",
              headers,
              body,
              signal: controller.signal,
            })
          );
          if (result.status >= 500) {
            throw new McpHttpError(503, "MCP request failed");
          }
          const data: unknown = result.body ? await result.json() : undefined;
          controller.signal.throwIfAborted();
          if (result.status >= 400 && outcome === "success") {
            outcome = "invalid";
          }
          response.status(result.status);
          if (data === undefined) {
            response.end();
          } else {
            response.json(data);
          }
        } finally {
          await handler.close();
        }
      } finally {
        this.inFlight--;
      }
    } catch (error) {
      if (controller.signal.aborted || response.headersSent) {
        return;
      }
      if (error instanceof UnauthorizedException) {
        outcome = "denied";
        const invalid = request.get("authorization") !== undefined ? ', error="invalid_token"' : "";
        response.set("WWW-Authenticate", this.identity.challenge() + invalid);
        this.fail(response, 401, "MCP bearer authorization is required");
      } else if (error instanceof McpHttpError) {
        outcome = error.status === 403 || error.status === 429 ? "denied" : "invalid";
        this.fail(response, error.status, error.message);
      } else {
        outcome = "error";
        this.fail(response, 503, "MCP request failed");
      }
    } finally {
      clearTimeout(timer);
    }
  }

  private readBody(
    request: Request,
    response: Response,
    signal: AbortSignal,
    draft: boolean
  ): Promise<string> {
    if (!request.is("application/json")) {
      throw new McpHttpError(415, "MCP requires application/json");
    }
    return new Promise((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      const parse = draft ? parseDraftBody : parseBody;
      parse(request, response, (error?: { status?: number }) => {
        signal.removeEventListener("abort", abort);
        if (error) {
          const status = error.status === 413 ? 413 : 400;
          reject(new McpHttpError(status, "Invalid or oversized MCP body"));
        } else {
          const body: unknown = request.body;
          resolve(Buffer.isBuffer(body) ? body.toString("utf8") : "");
        }
      });
    });
  }

  private fail(response: Response, status: number, message: string): void {
    response.status(status).json({
      jsonrpc: "2.0",
      id: null,
      error: { code: status >= 500 ? -32603 : -32600, message },
    });
  }
}

/** Mount the exact resource before Corely's legacy body parsers and credentialed CORS. */
export function configureRemoteMcpHttpTransport(app: Pick<INestApplication, "use" | "get">) {
  const transport = app.get(RemoteMcpHttpTransport);
  app.use((request: Request, response: Response, next: NextFunction) => {
    if (request.path !== MCP_PATH) {
      next();
      return;
    }
    void transport.handle(request, response);
  });
}
