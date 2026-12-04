import { EnvService, validateEnv } from "@corely/config";
import { PrismaExtKvAdapter, PrismaUnitOfWork } from "@corely/data";
import { Test } from "@nestjs/testing";
import type { HttpsOptions } from "@nestjs/common/interfaces/external/https-options.interface";
import { PrismaWorkspaceRepository } from "../../workspaces/infrastructure/adapters/prisma-workspace-repository.adapter";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import { AuthGuard } from "../adapters/http/auth.guard";
import {
  RemoteMcpConnectionsController,
  RemoteMcpOAuthController,
} from "../adapters/http/remote-mcp-oauth.controller";
import { configureRemoteMcpOAuthTransport } from "../adapters/http/remote-mcp-oauth-transport";
import { SsoHttpSecurity } from "../adapters/http/sso-http-security";
import { configureSsoHttpTransport } from "../adapters/http/sso-http-transport";
import { configureSsoSessionTransport } from "../adapters/http/sso-session-transport";
import { TOKEN_SERVICE_TOKEN } from "../application/ports/token-service.port";
import { RemoteMcpIdentity } from "../application/services/remote-mcp-identity";
import { RemoteMcpRegistration } from "../application/services/remote-mcp-registration";
import { SsoSessionService } from "../application/services/sso-session.service";
import { AuthorizeRequestContextUseCase } from "../application/use-cases/authorize-request-context.usecase";
import { GetWorkspacePermissionsUseCase } from "../application/use-cases/get-workspace-permissions.usecase";
import { PrismaCliGrantLock } from "../infrastructure/adapters/prisma-cli-grant-lock.adapter";
import { PrismaMembershipRepository } from "../infrastructure/adapters/prisma-membership-repository.adapter";
import { PrismaRolePermissionGrantRepository } from "../infrastructure/adapters/prisma-role-permission-grant-repository.adapter";
import { PrismaTenantRepository } from "../infrastructure/adapters/prisma-tenant-repository.adapter";
import { PrismaUserRepository } from "../infrastructure/adapters/prisma-user-repository.adapter";
import { JwtTokenService } from "../infrastructure/security/jwt.token-service";
import { SsoCrypto } from "../infrastructure/security/sso-crypto";
import { createSsoTestContext, ssoTestOrigins } from "./sso-test-context";

export const inspectorClient = {
  id: "corely-pilot-inspector",
  name: "MCP Inspector",
  redirectUris: ["http://127.0.0.1:6276/oauth/callback"],
};
export const sdkClient = {
  id: "corely-pilot-typescript",
  name: "Corely TypeScript MCP client",
  redirectUris: ["http://127.0.0.1:6277/oauth/callback"],
};

export async function createRemoteMcpTestContext({
  apiOrigin = "https://api.corely.test",
  backofficeOrigin = ssoTestOrigins.app,
  enabled = true,
  invoiceScopes = false,
  httpsOptions,
}: {
  apiOrigin?: string;
  backofficeOrigin?: string;
  enabled?: boolean;
  invoiceScopes?: boolean;
  httpsOptions?: HttpsOptions;
} = {}) {
  const fixture = await createSsoTestContext({ ...ssoTestOrigins, app: backofficeOrigin });
  const { prisma, tenantId, userId, membership, clock } = fixture;
  const legal = await prisma.legalEntity.create({
    data: {
      tenantId,
      kind: "COMPANY",
      legalName: "Synthetic studio",
      countryCode: "DE",
      currency: "EUR",
    },
  });
  const [workspace, otherWorkspace] = await Promise.all(
    ["Studio East", "Studio West"].map((name) =>
      prisma.workspace.create({ data: { tenantId, name, legalEntityId: legal.id } })
    )
  );
  const [workspaceMember] = await Promise.all(
    [workspace, otherWorkspace].map(({ id }) =>
      prisma.workspaceMembership.create({
        data: { userId, workspaceId: id, role: "MEMBER", status: "ACTIVE" },
      })
    )
  );
  const permission = await prisma.rolePermissionGrant.create({
    data: { tenantId, roleId: membership.roleId, permissionKey: "tasks.read", effect: "ALLOW" },
  });

  const repo = new PrismaWorkspaceRepository(prisma);
  const workspaces = new AuthorizeWorkspaceUseCase(repo);
  const members = new PrismaMembershipRepository(prisma);
  const users = new PrismaUserRepository(prisma);
  const tenants = new PrismaTenantRepository(prisma);
  const permissions = new GetWorkspacePermissionsUseCase(
    new PrismaRolePermissionGrantRepository(prisma),
    members,
    workspaces
  );
  const authorize = new AuthorizeRequestContextUseCase(
    members,
    workspaces,
    new PrismaUserRepository(prisma)
  );
  const sessions = new SsoSessionService(
    fixture.registrations,
    fixture.store,
    fixture.crypto,
    clock,
    members,
    tenants,
    authorize,
    users
  );
  const tokens = new JwtTokenService();
  const browserToken = tokens.generateAccessToken({
    userId,
    tenantId,
    email: fixture.email,
    roleIds: [],
  });
  function createIdentity(origin = apiOrigin, enabledOverride = enabled, secret = "b2".repeat(32)) {
    const registrations = new RemoteMcpRegistration(
      new EnvService(
        validateEnv({
          NODE_ENV: "test",
          APP_ENV: fixture.registrations.environment,
          DATABASE_URL: process.env.SSO_TEST_DATABASE_URL,
          CORELY_REMOTE_MCP_GRANTS_ENABLED: String(enabledOverride),
          CORELY_REMOTE_MCP_API_ORIGIN: origin,
          CORELY_REMOTE_MCP_BACKOFFICE_ORIGIN: backofficeOrigin,
          CORELY_REMOTE_MCP_SECRET: secret,
          CORELY_MCP_INVOICE_READ_ENABLED: String(invoiceScopes),
          CORELY_MCP_INVOICE_WRITE_ENABLED: String(invoiceScopes),
          CORELY_MCP_INVOICE_APPROVAL_EPOCH: "synthetic-invoice-epoch",
          CORELY_REMOTE_MCP_CLIENTS: JSON.stringify([
            inspectorClient,
            invoiceScopes
              ? { ...sdkClient, scopes: ["invoices.read", "invoices.write"] }
              : sdkClient,
          ]),
        })
      )
    );
    const identity = new RemoteMcpIdentity(
      registrations,
      sessions,
      workspaces,
      permissions,
      users,
      new SsoCrypto(registrations.secret),
      new PrismaExtKvAdapter(prisma),
      new PrismaCliGrantLock(prisma),
      new PrismaUnitOfWork(prisma),
      fixture.audit,
      clock
    );
    return { identity, registrations };
  }
  const { identity, registrations } = createIdentity();
  const module = await Test.createTestingModule({
    controllers: [RemoteMcpOAuthController, RemoteMcpConnectionsController],
    providers: [
      { provide: RemoteMcpRegistration, useValue: registrations },
      { provide: RemoteMcpIdentity, useValue: identity },
      { provide: AuthorizeRequestContextUseCase, useValue: authorize },
      { provide: TOKEN_SERVICE_TOKEN, useValue: tokens },
      { provide: SsoSessionService, useValue: sessions },
      {
        provide: SsoHttpSecurity,
        useValue: new SsoHttpSecurity(fixture.registrations, fixture.crypto),
      },
      AuthGuard,
    ],
  }).compile();
  const app = module.createNestApplication({ bodyParser: false, logger: false, httpsOptions });
  configureRemoteMcpOAuthTransport(app);
  configureSsoSessionTransport(app);
  configureSsoHttpTransport(app);
  return {
    ...fixture,
    app,
    browserToken,
    createIdentity,
    identity,
    registrations,
    permission,
    permissions,
    workspace,
    otherWorkspace,
    workspaceMember,
    async cleanup() {
      await app.close();
      await prisma.extKv.deleteMany({ where: { tenantId, moduleId: "identity-remote-mcp" } });
      await prisma.workspace.deleteMany({ where: { tenantId } });
      await fixture.cleanup();
    },
  };
}
