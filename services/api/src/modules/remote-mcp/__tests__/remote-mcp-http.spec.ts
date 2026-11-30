import { EnvService } from "@corely/config";
import { DAILY_WORK_LOOKUP_TOOL, type DailyWorkToolResult } from "@corely/contracts";
import { PrismaExtKvAdapter } from "@corely/data";
import type { UseCaseContext } from "@corely/kernel";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import {
  ForbiddenException,
  Logger,
  UnauthorizedException,
  type INestApplication,
} from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { json } from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RemoteMcpIdentity } from "../../identity/public";
import { EmployeeTasksUseCase } from "../../tasks/public";
import {
  configureRemoteMcpHttpTransport,
  RemoteMcpHttpTransport,
} from "../adapters/http/remote-mcp-http-transport";
import { REMOTE_MCP_PROTOCOL_VERSION } from "../adapters/http/remote-mcp-server";

const createSummary = (workspace: string): DailyWorkToolResult => ({
  tasks: [
    {
      id: "2474dea4-9894-4aae-9f5a-574a0ab7a2e8",
      title: `Synthetic checklist for ${workspace}`,
      status: "OPEN",
      dueAt: null,
      updatedAt: "2026-11-29T09:05:00.000Z",
      sourceUrl: "https://backoffice.test/tasks?task=2474dea4-9894-4aae-9f5a-574a0ab7a2e8",
    },
  ],
  retrievedAt: "2026-11-29T09:15:00.000Z",
  truncated: false,
});

const allowedGrants = new Map([
  ["Bearer synthetic-a", { tenantId: "tenant-a", workspaceId: "workspace-a", userId: "member-a" }],
  ["Bearer synthetic-b", { tenantId: "tenant-a", workspaceId: "workspace-b", userId: "member-a" }],
  ["Bearer synthetic-c", { tenantId: "tenant-c", workspaceId: "workspace-c", userId: "member-c" }],
]);

describe("Remote MCP Streamable HTTP", () => {
  let app: INestApplication;
  let resource: URL;
  let enabled: boolean;
  let grantsEnabled: boolean;
  let member: boolean;
  let revoked: boolean;
  let canRead: boolean;
  let tasksEnabled: boolean;
  const authenticate = vi.fn(async (header?: string) => {
    const scope = allowedGrants.get(header ?? "");
    if (!scope || !member || revoked) {
      throw new UnauthorizedException("internal identity error");
    }
    return { ...scope, grantId: "synthetic-grant", roleIds: [], scopes: ["tasks.read"] };
  });
  const authorizeToolLookup = vi.fn(async (_context: UseCaseContext) => {
    if (!canRead || !tasksEnabled) {
      throw new ForbiddenException("internal task policy error");
    }
  });
  const lookupForTool = vi.fn(async (_input: unknown, context: UseCaseContext) => {
    await authorizeToolLookup(context);
    return createSummary(context.workspaceId ?? "invalid");
  });
  const claimFixedWindow = vi.fn(async () => true);

  beforeEach(async () => {
    enabled = grantsEnabled = member = canRead = tasksEnabled = true;
    revoked = false;
    vi.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        RemoteMcpHttpTransport,
        { provide: EnvService, useValue: { getValue: () => enabled } },
        {
          provide: RemoteMcpIdentity,
          useValue: {
            enabled: () => grantsEnabled,
            resource: () => resource.href,
            authenticate,
            challenge: () =>
              `Bearer resource_metadata="${resource.origin}/.well-known/oauth-protected-resource/mcp", scope="tasks.read"`,
          },
        },
        { provide: EmployeeTasksUseCase, useValue: { authorizeToolLookup, lookupForTool } },
        { provide: PrismaExtKvAdapter, useValue: { claimFixedWindow } },
      ],
    }).compile();
    app = module.createNestApplication({ bodyParser: false, logger: false });
    configureRemoteMcpHttpTransport(app);
    app.enableCors({ origin: true, credentials: true });
    app.use(json({ limit: "50mb" }));
    await app.listen(0, "127.0.0.1");
    resource = new URL("/mcp", await app.getUrl());
  });

  afterEach(async () => {
    await app?.close();
    vi.restoreAllMocks();
  });

  function wire(method: string, params: Record<string, unknown> = {}, bearer = "synthetic-a") {
    return request(app.getHttpServer())
      .post("/mcp")
      .set("Authorization", `Bearer ${bearer}`)
      .set("Accept", "application/json, text/event-stream")
      .set("MCP-Protocol-Version", REMOTE_MCP_PROTOCOL_VERSION)
      .set("Mcp-Method", method)
      .send({
        jsonrpc: "2.0",
        id: 1,
        method,
        params: {
          ...params,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": REMOTE_MCP_PROTOCOL_VERSION,
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      });
  }

  function call(args: Record<string, unknown>, name: string = DAILY_WORK_LOOKUP_TOOL.name) {
    return wire("tools/call", { name, arguments: args }).set("Mcp-Name", name);
  }

  it("negotiates the pinned revision with an external SDK and returns the shared projection", async () => {
    const client = new Client(
      { name: "corely-mcp-smoke", version: "1.0.0" },
      { versionNegotiation: { mode: { pin: REMOTE_MCP_PROTOCOL_VERSION } } }
    );
    try {
      await client.connect(
        new StreamableHTTPClientTransport(resource, {
          requestInit: { headers: { Authorization: "Bearer synthetic-a" } },
        })
      );
      expect(client.getProtocolEra()).toBe("modern");
      expect(client.getServerVersion()).toMatchObject({ name: "corely-daily-work" });
      expect(client.getServerCapabilities()).toEqual({ tools: {} });
      const { tools } = await client.listTools();
      expect(tools).toEqual([
        expect.objectContaining({
          ...DAILY_WORK_LOOKUP_TOOL,
          annotations: expect.objectContaining({ readOnlyHint: true, destructiveHint: false }),
        }),
      ]);
      expect((await client.listTools()).tools).toEqual(tools);
      const result = await client.callTool({ name: DAILY_WORK_LOOKUP_TOOL.name });
      expect(result.structuredContent).toEqual(createSummary("workspace-a"));
      expect(lookupForTool).toHaveBeenCalledWith(
        { status: "OPEN" },
        expect.objectContaining({
          tenantId: "tenant-a",
          workspaceId: "workspace-a",
          userId: "member-a",
        })
      );
    } finally {
      await client.close();
    }
  });

  it.each(["ordinary-session", "wrong-audience", "revoked", "removed-member"])(
    "returns a protected resource challenge for %s credentials",
    async (status) => {
      revoked = status === "revoked";
      member = status !== "removed-member";
      const token = revoked || !member ? "synthetic-a" : status;
      const denied = await wire("tools/list", {}, token).expect(401);
      expect(denied.headers["www-authenticate"]).toContain(
        `resource_metadata="${resource.origin}/.well-known/oauth-protected-resource/mcp"`
      );
      expect(denied.headers["cache-control"]).toBe("no-store");
      expect(denied.text).not.toContain(token);
      expect(denied.text).not.toContain("internal identity error");
      expect(authorizeToolLookup).not.toHaveBeenCalled();
    }
  );

  it("does not accept browser cookies as MCP credentials", async () => {
    await request(app.getHttpServer())
      .post("/mcp")
      .set("Cookie", "session=synthetic-session")
      .send({})
      .expect(401);
    expect(authenticate).toHaveBeenCalledWith(undefined);
  });

  it("isolates tenant and workspace by bearer grant, ignoring caller routing headers", async () => {
    const names = { name: DAILY_WORK_LOOKUP_TOOL.name, arguments: {} };
    for (const [bearer, context] of allowedGrants) {
      const result = await wire("tools/call", names, bearer.slice("Bearer ".length))
        .set("Mcp-Name", names.name)
        .set("X-Tenant-Id", "untrusted-tenant")
        .set("X-Workspace-Id", "untrusted-workspace")
        .expect(200);
      expect(result.body.result.structuredContent).toEqual(createSummary(context.workspaceId));
      expect(lookupForTool).toHaveBeenLastCalledWith(
        { status: "OPEN" },
        expect.objectContaining(context)
      );
      expect(result.headers["cache-control"]).toBe("no-store");
      expect(result.headers["mcp-session-id"]).toBeUndefined();
    }
  });

  it.each(["permission", "entitlement"])("rechecks changed %s on list and call", async (change) => {
    await wire("tools/list").expect(200);
    canRead = change !== "permission";
    tasksEnabled = change !== "entitlement";
    const list = await wire("tools/list").expect(200);
    expect(list.body.result.tools).toEqual([]);
    const denied = await call({}).expect(200);
    expect(denied.body.result).toMatchObject({ isError: true });
    expect(denied.body.result.structuredContent).toBeUndefined();
    expect(denied.text).not.toContain("internal task policy error");
  });

  it("rejects arbitrary tools and extra task filter fields", async () => {
    const invalid = await call({ workspaceId: "other" }).expect(200);
    expect(invalid.body.result.isError).toBe(true);
    const write = await call({}, "create_task");
    expect(write.body.error).toMatchObject({ code: -32602, message: "Tool unavailable" });
    expect(lookupForTool).not.toHaveBeenCalled();
  });

  it("rejects invalid output without returning private task values", async () => {
    lookupForTool.mockResolvedValueOnce({
      ...createSummary("workspace-a"),
      tasks: createSummary("workspace-a").tasks.map((task) => ({
        ...task,
        privateField: "synthetic private value",
      })),
    });
    const response = await call({}).expect(200);
    expect(response.body.result.isError).toBe(true);
    expect(response.text).not.toContain("synthetic private value");
  });

  it("rejects untrusted origins and host aliases before checking credentials", async () => {
    const denied = await wire("tools/list").set("Origin", "https://foreign.test").expect(403);
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
    await wire("tools/list").set("Host", "rebound.test").expect(403);
    expect(authenticate).not.toHaveBeenCalled();
  });

  it("enforces request limits and rejects legacy or malformed HTTP", async () => {
    const blocked = await request(app.getHttpServer()).get("/mcp").expect(405);
    expect(blocked.headers.allow).toBe("POST");
    await request(app.getHttpServer())
      .post("/mcp")
      .set("Authorization", "Bearer synthetic-a")
      .set("Accept", "application/json, text/event-stream")
      .type("json")
      .send("{")
      .expect(400);
    await call({ status: "x".repeat(8500) }).expect(413);
    await wire("tools/list").set("MCP-Protocol-Version", "2025-11-25").expect(400);
    await wire("tools/list").set("Mcp-Method", "tools/call").expect(400);
    claimFixedWindow.mockResolvedValueOnce(false);
    const rateLimited = await wire("tools/list").expect(429);
    expect(rateLimited.headers["retry-after"]).toBe("60");
    expect(lookupForTool).not.toHaveBeenCalled();
  });

  it("returns a timeout without delivering a late task result", async () => {
    let complete: (result: DailyWorkToolResult) => void = () => {};
    lookupForTool.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        })
    );
    const response = await call({}).expect(504);
    complete(createSummary("workspace-a"));
    expect(response.text).not.toContain("Synthetic checklist");
  }, 8_000);

  it("logs bounded request metadata for successful and denied outcomes", async () => {
    const logs = vi.spyOn(Logger.prototype, "log").mockImplementation(() => {});
    await call({}).expect(200);
    await wire("tools/list", {}, "unavailable-bearer").expect(401);
    const events = logs.mock.calls.map(([event]) => event);
    expect(events).toEqual(
      expect.arrayContaining([
        {
          event: "remote_mcp.request",
          method: "tools/call",
          durationMs: expect.any(Number),
          status: 200,
          outcome: "success",
        },
        {
          event: "remote_mcp.request",
          method: "tools/list",
          durationMs: expect.any(Number),
          status: 401,
          outcome: "denied",
        },
      ])
    );
    const logText = JSON.stringify(events);
    expect(logText).not.toContain("Synthetic checklist");
    expect(logText).not.toContain("unavailable-bearer");
    expect(logText).not.toContain("tenant-a");
    expect(logText).not.toContain("member-a");
  });

  it.each(["remote transport", "remote identity"])(
    "fails closed when %s is disabled",
    async (flag) => {
      enabled = flag !== "remote transport";
      grantsEnabled = flag !== "remote identity";
      await wire("tools/list").expect(404);
      expect(authenticate).not.toHaveBeenCalled();
    }
  );
});
