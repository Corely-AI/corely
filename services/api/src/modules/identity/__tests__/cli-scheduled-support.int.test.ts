import { randomUUID } from "node:crypto";
import {
  cliAgentProof,
  cliScheduledSupportProof,
  scheduledSupportOperations,
} from "@corely/contracts";
import { PrismaExtKvAdapter, PrismaUnitOfWork } from "@corely/data";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AuthorizeWorkspaceUseCase, ListWorkspacesUseCase } from "../../workspaces/public";
import { PrismaWorkspaceRepository } from "../../workspaces/infrastructure/adapters/prisma-workspace-repository.adapter";
import { CliAgentController } from "../adapters/http/cli-agent.controller";
import { CliScheduledSupportController } from "../adapters/http/cli-scheduled-support.controller";
import { CliSsoController } from "../adapters/http/cli-sso.controller";
import { SsoHttpSecurity } from "../adapters/http/sso-http-security";
import { configureSsoHttpTransport } from "../adapters/http/sso-http-transport";
import { CliAgentGrantsService } from "../application/services/cli-agent-grants.service";
import { CliAgentOperations } from "../application/services/cli-agent-operations";
import { CliScheduledSupportService } from "../application/services/cli-scheduled-support.service";
import { SsoService } from "../application/services/sso.service";
import { SsoSessionService } from "../application/services/sso-session.service";
import { AuthorizeRequestContextUseCase } from "../application/use-cases/authorize-request-context.usecase";
import { PrismaCliGrantLock } from "../infrastructure/adapters/prisma-cli-grant-lock.adapter";
import { PrismaMembershipRepository } from "../infrastructure/adapters/prisma-membership-repository.adapter";
import { PrismaTenantRepository } from "../infrastructure/adapters/prisma-tenant-repository.adapter";
import { PrismaUserRepository } from "../infrastructure/adapters/prisma-user-repository.adapter";
import {
  createSsoTestContext,
  ssoTestOrigins as origins,
  ssoTestProxyKey,
} from "../testkit/sso-test-context";

const root = "/sso/cli/scheduled-support";
const listOperation = scheduledSupportOperations.list;
const dayMs = 86_400_000;

async function setup(enabled: boolean) {
  const fixture = await createSsoTestContext(origins, false, true, true, enabled);
  const { prisma, tenantId, userId, registrations, clock, service, crypto, audit } = fixture;
  const workspaceRepo = new PrismaWorkspaceRepository(prisma);
  const workspaces = new AuthorizeWorkspaceUseCase(workspaceRepo);
  const memberships = new PrismaMembershipRepository(prisma);
  const users = new PrismaUserRepository(prisma);
  const sessions = new SsoSessionService(
    registrations,
    fixture.store,
    crypto,
    clock,
    memberships,
    new PrismaTenantRepository(prisma),
    new AuthorizeRequestContextUseCase(memberships, workspaces, users),
    users
  );
  const operations = new CliAgentOperations();
  const ownerPolicy = { appEnabled: true, permission: true };
  let executionCount = 0;
  operations.register({
    id: listOperation,
    audience: "scheduled-support",
    description: "Synthetic support capability",
    input: z.object({ reject: z.string().optional() }).strict(),
    authorize: async () => {
      if (!ownerPolicy.appEnabled || !ownerPolicy.permission) {
        throw new ForbiddenException();
      }
    },
    execute: async ({ reject }, { workspaceId, runId }) => {
      if (reject) {
        throw new BadRequestException("Synthetic operation rejected");
      }
      executionCount++;
      return { workspaceId, runId };
    },
  });
  const kv = new PrismaExtKvAdapter(prisma);
  const lock = new PrismaCliGrantLock(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const security = new SsoHttpSecurity(registrations, crypto);
  const module = await Test.createTestingModule({
    controllers: [CliScheduledSupportController, CliAgentController, CliSsoController],
    providers: [
      {
        provide: CliAgentGrantsService,
        useValue: new CliAgentGrantsService(
          registrations,
          service,
          sessions,
          workspaces,
          kv,
          lock,
          uow,
          audit,
          clock,
          operations
        ),
      },
      {
        provide: CliScheduledSupportService,
        useValue: new CliScheduledSupportService(
          registrations,
          service,
          sessions,
          workspaces,
          operations,
          kv,
          lock,
          uow,
          audit,
          clock,
          crypto
        ),
      },
      { provide: SsoSessionService, useValue: sessions },
      { provide: SsoService, useValue: service },
      { provide: SsoHttpSecurity, useValue: security },
      { provide: ListWorkspacesUseCase, useValue: new ListWorkspacesUseCase(workspaceRepo) },
    ],
  }).compile();
  const app = module.createNestApplication({ bodyParser: false, logger: false });
  configureSsoHttpTransport(app);
  await app.init();
  const client = request(app.getHttpServer());
  const ingress = {
    "x-corely-sso-origin": origins.login,
    "x-corely-sso-proxy-key": ssoTestProxyKey,
    Accept: "application/json",
  };
  const legal = await prisma.legalEntity.create({
    data: {
      tenantId,
      kind: "COMPANY",
      legalName: "Synthetic company",
      countryCode: "DE",
      currency: "EUR",
    },
  });
  const [workspace, neighbor] = await Promise.all(
    ["Synthetic Support", "Synthetic Neighbor"].map((name) =>
      prisma.workspace.create({ data: { tenantId, name, legalEntityId: legal.id } })
    )
  );
  const membership = await prisma.workspaceMembership.create({
    data: { workspaceId: workspace.id, userId, role: "OWNER" },
  });
  await prisma.workspaceMembership.create({
    data: { workspaceId: neighbor.id, userId, role: "OWNER" },
  });
  const scope = { tenantId, workspaceId: workspace.id };

  async function managerSession() {
    const login = await fixture.login();
    const verifier = crypto.secret();
    const state = crypto.secret();
    const port = 43124;
    const start = await service.startCli(
      { port, state, challenge: crypto.challenge(verifier) },
      "synthetic"
    );
    const requestId = new URL(start.redirectTo).searchParams.get("request")!;
    const { csrfToken } = await service.cliConsent(requestId, login.centralHandle);
    const consent = await service.cliConsent(requestId, login.centralHandle, csrfToken);
    const { accessToken } = await service.exchangeCli({
      request: requestId,
      code: new URL(consent.redirectTo).searchParams.get("code")!,
      state,
      verifier,
      port,
    });
    return accessToken;
  }

  function prepare() {
    const agentId = randomUUID();
    const secret = crypto.secret();
    return {
      agentId,
      bootstrap: `corely-support-agent.${agentId}.${secret}`,
      secret,
      grant: {
        ...scope,
        agentId,
        name: "Synthetic scheduled agent",
        operations: [listOperation],
        fingerprint: crypto.hash(cliScheduledSupportProof(scope, agentId, secret)),
        durationDays: 2,
      },
    };
  }

  return {
    ...fixture,
    client,
    sessions,
    ownerPolicy,
    count: () => executionCount,
    scope,
    neighbor,
    managerSession,
    prepare,
    membership,
    post: (path: string, token: string, body: object) =>
      client.post(path).set(ingress).set("Authorization", `Bearer ${token}`).send(body),
    get: (path: string, token: string, query: object) =>
      client.get(path).set(ingress).set("Authorization", `Bearer ${token}`).query(query),
    cleanup: async () => {
      await app.close();
      await prisma.extKv.deleteMany({
        where: {
          tenantId,
          moduleId: { in: ["identity-cli-agent-grants", "identity-cli-scheduled-support"] },
        },
      });
      await prisma.workspace.deleteMany({ where: { tenantId } });
      await fixture.cleanup();
    },
  };
}

describe.skipIf(!process.env.SSO_TEST_DATABASE_URL)("scheduled support CLI authorization", () => {
  it("authorizes successive daily runs and rejects replay, inaccessible scopes, stale authority, revocation and expiry", async () => {
    const f = await setup(true);
    const { scope } = f;
    const agent = f.prepare();
    const revoked = f.prepare();
    const run1 = { ...scope, runId: randomUUID() };
    const run2 = { ...scope, runId: randomUUID() };
    const sensitiveInput = "synthetic-customer-content-redaction-check";
    const execute = (token: string, run = run1, input = {}) =>
      f.post(`${root}/operations/${listOperation}`, token, { ...run, input });
    const issue = (run = run1, target = agent, action = listOperation) =>
      f.post(`${root}/credentials`, target.bootstrap, { ...run, action });
    async function executionToken(run = run1, target = agent, action: string = listOperation) {
      const { body } = await f
        .post(`${root}/credentials`, target.bootstrap, { ...run, action })
        .expect(201);
      return `corely-support-run.${target.agentId}.${body.secret}`;
    }

    try {
      const manager = await f.managerSession();
      const grant = (body: object) => f.post(`${root}/grants`, manager, body);
      await grant({ ...agent.grant, operations: ["support.reply.send"] }).expect(400);
      await grant({ ...agent.grant, operations: [scheduledSupportOperations.read] }).expect(400);
      await grant({ ...agent.grant, durationDays: 31 }).expect(400);
      f.ownerPolicy.appEnabled = false;
      await grant(agent.grant).expect(403);
      f.ownerPolicy.appEnabled = true;
      const created = await grant(agent.grant).expect(201);
      expect(created.body).toMatchObject({
        agentId: agent.agentId,
        operations: [listOperation],
        revokedAt: null,
      });
      expect(created.text).not.toContain(agent.grant.fingerprint);
      await grant(revoked.grant).expect(201);
      await f.post(`${root}/grants`, agent.bootstrap, agent.grant).expect(401);
      await f.get("/sso/cli/account", agent.bootstrap, {}).expect(401);
      await f.get(`${root}/grants`, agent.bootstrap, scope).expect(401);
      await f
        .post("/sso/cli/grants", manager, {
          ...scope,
          agentId: agent.agentId,
          name: agent.grant.name,
          fingerprint: agent.grant.fingerprint,
          durationMinutes: 60,
          operations: [listOperation],
        })
        .expect(400);
      await issue({ ...run1, workspaceId: f.neighbor.id }).expect(401);
      await issue({ ...run1, tenantId: "synthetic-other-tenant" }).expect(401);
      await f
        .post(`${root}/credentials`, agent.bootstrap, {
          ...run1,
          action: scheduledSupportOperations.propose,
        })
        .expect(403);
      await f
        .post(`${root}/credentials`, agent.bootstrap, { ...run1, action: "workspace.describe" })
        .expect(400);
      const staleAfterRenewal = await executionToken();
      const renewed = await f
        .post(`${root}/grants/${agent.agentId}/renew`, manager, { ...scope, durationDays: 2 })
        .expect(200);
      expect(renewed.body.operations).toEqual([listOperation]);
      await execute(staleAfterRenewal).expect(401);
      await f.sessions.logoutCli(manager);

      const discovery = await executionToken(run1, agent, "capabilities");
      await execute(discovery).expect(401);
      const { body: capabilities } = await f
        .get(`${root}/capabilities`, discovery, run1)
        .expect(200);
      expect(capabilities).toEqual([expect.objectContaining({ id: listOperation })]);
      await f.get(`${root}/capabilities`, discovery, run1).expect(401);
      const token1 = await executionToken();
      await execute(token1, run2).expect(401);
      await execute(token1, { ...run1, workspaceId: f.neighbor.id }).expect(401);
      const responses = await Promise.all([execute(token1), execute(token1)]);
      expect(responses.map(({ status }) => status).sort()).toEqual([200, 401]);
      expect(responses.find(({ status }) => status === 200)?.body).toEqual({
        workspaceId: scope.workspaceId,
        runId: run1.runId,
      });
      expect(f.count()).toBe(1);
      const aborted = await executionToken();
      await execute(aborted, run1, { reject: sensitiveInput }).expect(400);
      await execute(aborted).expect(401);

      const lostAuthority = await executionToken();
      await f.prisma.workspaceMembership.update({
        where: { id: f.membership.id },
        data: { role: "MEMBER" },
      });
      await issue().expect(403);
      await execute(lostAuthority).expect(403);
      await f.prisma.workspaceMembership.update({
        where: { id: f.membership.id },
        data: { role: "OWNER" },
      });
      await execute(lostAuthority).expect(401);
      const appDisabled = await executionToken();
      f.ownerPolicy.appEnabled = false;
      await execute(appDisabled).expect(403);
      f.ownerPolicy.appEnabled = true;
      f.ownerPolicy.permission = false;
      await issue().expect(403);
      f.ownerPolicy.permission = true;
      const tooLate = await executionToken();
      f.advance(120_000);
      await execute(tooLate).expect(401);

      await execute(await executionToken(run1, revoked)).expect(200);
      const revokedToken = await executionToken(run1, revoked);
      const managerAgain = await f.managerSession();
      await f.post(`${root}/grants/${revoked.agentId}/revoke`, managerAgain, scope).expect(200);
      await execute(revokedToken).expect(401);
      await f
        .post(`${root}/grants/${revoked.agentId}/renew`, managerAgain, {
          ...scope,
          durationDays: 2,
        })
        .expect(409);
      await f.sessions.logoutCli(managerAgain);
      f.advance(dayMs - 120_000);
      await issue(run2, revoked).expect(401);
      await execute(await executionToken(run2), run2).expect(200, {
        workspaceId: scope.workspaceId,
        runId: run2.runId,
      });
      expect(f.count()).toBe(3);
      f.advance(dayMs);
      await issue(run2).expect(401);

      const history = await f.prisma.auditLog.findMany({
        where: {
          tenantId: scope.tenantId,
          action: { startsWith: "identity.cli_scheduled_support." },
        },
      });
      expect(history.map(({ action }) => action)).toEqual(
        expect.arrayContaining([
          "identity.cli_scheduled_support.created",
          "identity.cli_scheduled_support.renewed",
          "identity.cli_scheduled_support.credential_issued",
          "identity.cli_scheduled_support.completed",
          "identity.cli_scheduled_support.failed",
          "identity.cli_scheduled_support.revoked",
        ])
      );
      const audit = JSON.stringify(history);
      for (const privateValue of [
        agent.secret,
        agent.grant.fingerprint,
        token1.split(".").at(-1),
        sensitiveInput,
      ]) {
        expect(audit).not.toContain(privateValue);
      }
      expect(audit).toContain(run1.runId);
      expect(audit).toContain(run2.runId);
    } finally {
      await f.cleanup();
    }
  }, 20_000);

  it("keeps scheduled grants disabled independently and preserves interactive discovery", async () => {
    const f = await setup(false);
    try {
      const manager = await f.managerSession();
      const agent = f.prepare();
      await f
        .post(`${root}/grants`, manager, agent.grant)
        .expect(404, { message: "Scheduled support access is disabled." });
      await f
        .post(`${root}/credentials`, agent.bootstrap, {
          ...f.scope,
          runId: randomUUID(),
          action: listOperation,
        })
        .expect(404);
      const interactive = {
        ...f.scope,
        agentId: agent.agentId,
        name: "Synthetic interactive agent",
        fingerprint: f.crypto.hash(cliAgentProof(f.scope, agent.agentId, agent.secret)),
        durationMinutes: 60,
        operations: ["workspace.describe"],
      };
      await f.post("/sso/cli/grants", manager, { ...interactive, durationMinutes: 61 }).expect(400);
      await f.post("/sso/cli/grants", manager, interactive).expect(201);
      const token = `corely-agent.${agent.agentId}.${agent.secret}`;
      const { body } = await f.get("/sso/cli/capabilities", token, f.scope).expect(200);
      expect(body.map(({ id }: { id: string }) => id)).toEqual(["workspace.describe"]);
      await f
        .post(`/sso/cli/operations/${listOperation}`, token, { ...f.scope, input: {} })
        .expect(403);
      f.advance(60 * 60_000);
      await f.get("/sso/cli/capabilities", token, f.scope).expect(401);
    } finally {
      await f.cleanup();
    }
  });
});
