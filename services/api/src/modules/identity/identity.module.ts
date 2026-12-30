import { TENANT_ADMIN_SESSION_LOCK } from "./application/ports/tenant-admin-session-lock.port";
import { PrismaTenantAdminSessionLock } from "./infrastructure/adapters/prisma-tenant-admin-session-lock.adapter";
import { SsoSessionService } from "./application/services/sso-session.service";
import { randomBytes } from "node:crypto";
import { AssociateInvitedAccountUseCase } from "./application/use-cases/associate-invited-account.usecase";
import { CliAgentController } from "./adapters/http/cli-agent.controller";
import { CliAgentGrantsService } from "./application/services/cli-agent-grants.service";
import { CliScheduledSupportController } from "./adapters/http/cli-scheduled-support.controller";
import { CliScheduledSupportService } from "./application/services/cli-scheduled-support.service";
import { CLI_GRANT_LOCK } from "./application/ports/cli-grant-lock.port";
import { PrismaCliGrantLock } from "./infrastructure/adapters/prisma-cli-grant-lock.adapter";
import { CliSsoController } from "./adapters/http/cli-sso.controller";
import { SsoController } from "./adapters/http/sso.controller";
import { SsoHttpSecurity } from "./adapters/http/sso-http-security";
import { SsoService } from "./application/services/sso.service";
import { SsoRegistrationService } from "./application/services/sso-registration.service";
import { PrismaSsoStore } from "./infrastructure/adapters/prisma-sso-store.adapter";
import { SSO_STORE } from "./application/ports/sso-store.port";
import { SSO_CRYPTO } from "./application/ports/sso-crypto.port";
import {
  SsoEmailCodeService,
  DeliverSsoEmailCodeUseCase,
} from "./application/services/sso-email-code.service";
import { SSO_EMAIL } from "./application/ports/sso-email.port";
import { ResendSsoEmailAdapter } from "./infrastructure/adapters/resend-sso-email.adapter";
import { SsoCrypto } from "./infrastructure/security/sso-crypto";
import {
  REMOTE_MCP_CRYPTO,
  RemoteMcpRegistration,
} from "./application/services/remote-mcp-registration";
import { RemoteMcpIdentity } from "./application/services/remote-mcp-identity";
import {
  RemoteMcpConnectionsController,
  RemoteMcpOAuthController,
} from "./adapters/http/remote-mcp-oauth.controller";
import { INVITED_ACCOUNT_PORT } from "./application/ports/invited-account.port";
import { PrismaInvitedAccountAdapter } from "./infrastructure/adapters/prisma-invited-account.adapter";
/* eslint @typescript-eslint/no-explicit-any: "error" */
import { Module, forwardRef } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { DataModule, PrismaOutboxAdapter } from "@corely/data";
import { EnvModule, EnvService } from "@corely/config";
import { OUTBOX_PORT } from "@corely/kernel";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { PlatformModule } from "../platform/platform.module";
import { PlatformEntitlementsModule } from "../platform-entitlements/platform-entitlements.module";

// Controllers
import { AuthController } from "./adapters/http/auth.controller";
import { RolesController } from "./adapters/http/roles.controller";
import { PermissionsController } from "./adapters/http/permissions.controller";
import { TenantAdminSessions } from "./application/services/tenant-admin-sessions";
import { TenantAdminSessionController } from "./adapters/http/tenant-admin-session.controller";
import { TenantsController } from "./adapters/http/tenants.controller";

// Infrastructure adapters
import { SignUpUseCase } from "./application/use-cases/sign-up.usecase";
import { SignInUseCase } from "./application/use-cases/sign-in.usecase";
import { RefreshTokenUseCase } from "./application/use-cases/refresh-token.usecase";
import { SignOutUseCase } from "./application/use-cases/sign-out.usecase";
import { SwitchTenantUseCase } from "./application/use-cases/switch-tenant.usecase";
import { AuthGuard } from "./adapters/http/auth.guard";
import { CliSessionGuard } from "./adapters/http/cli-session.guard";
import { RbacGuard } from "./adapters/http/rbac.guard";

// Security
import { BcryptPasswordHasher } from "./infrastructure/security/bcrypt.password-hasher";
import { JwtTokenService } from "./infrastructure/security/jwt.token-service";

// Ports / Tokens
import { PASSWORD_HASHER_TOKEN } from "./application/ports/password-hasher.port";
import { TOKEN_SERVICE_TOKEN } from "./application/ports/token-service.port";
import { AUDIT_PORT_TOKEN } from "./application/ports/audit.port";
import { PrismaAuditRepository } from "./infrastructure/adapters/prisma-audit-repository.adapter";
import { PrismaMembershipRepository } from "./infrastructure/adapters/prisma-membership-repository.adapter";
import { PrismaRefreshTokenRepository } from "./infrastructure/adapters/prisma-refresh-token-repository.adapter";
import { PrismaPasswordResetTokenRepository } from "./infrastructure/adapters/prisma-password-reset-token-repository.adapter";
import { ResendPasswordResetEmailAdapter } from "./infrastructure/adapters/resend-password-reset-email.adapter";
import { PrismaRoleRepository } from "./infrastructure/adapters/prisma-role-repository.adapter";
import { PrismaRolePermissionGrantRepository } from "./infrastructure/adapters/prisma-role-permission-grant-repository.adapter";
import { PrismaTenantRepository } from "./infrastructure/adapters/prisma-tenant-repository.adapter";
import { PrismaUserRepository } from "./infrastructure/adapters/prisma-user-repository.adapter";
import { MEMBERSHIP_REPOSITORY_TOKEN } from "./application/ports/membership-repository.port";
import { REFRESH_TOKEN_REPOSITORY_TOKEN } from "./application/ports/refresh-token-repository.port";
import { PASSWORD_RESET_TOKEN_REPOSITORY_TOKEN } from "./application/ports/password-reset-token-repository.port";
import { PASSWORD_RESET_EMAIL_PORT } from "./application/ports/password-reset-email.port";
import { ROLE_REPOSITORY_TOKEN } from "./application/ports/role-repository.port";
import { ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN } from "./application/ports/role-permission-grant-repository.port";
import { TENANT_REPOSITORY_TOKEN } from "./application/ports/tenant-repository.port";
import { USER_REPOSITORY_TOKEN } from "./application/ports/user-repository.port";
import { PERMISSION_CATALOG_PORT } from "./application/ports/permission-catalog.port";
import { PermissionCatalogRegistry } from "./permissions/permission-catalog";
import { ListRolesUseCase } from "./application/use-cases/list-roles.usecase";
import { CreateRoleUseCase } from "./application/use-cases/create-role.usecase";
import { UpdateRoleUseCase } from "./application/use-cases/update-role.usecase";
import { DeleteRoleUseCase } from "./application/use-cases/delete-role.usecase";
import { GetPermissionCatalogUseCase } from "./application/use-cases/get-permission-catalog.usecase";
import { GetEffectivePermissionsUseCase } from "./application/use-cases/get-effective-permissions.usecase";
import { GetRolePermissionsUseCase } from "./application/use-cases/get-role-permissions.usecase";
import { UpdateRolePermissionsUseCase } from "./application/use-cases/update-role-permissions.usecase";
import { SyncRolePermissionsFromManifestsUseCase } from "./application/use-cases/sync-role-permissions-from-manifests.usecase";
import { ListTenantsUseCase } from "./application/use-cases/list-tenants.usecase";
import { CreateTenantUseCase } from "./application/use-cases/create-tenant.usecase";
import { UpdateTenantUseCase } from "./application/use-cases/update-tenant.usecase";
import { ListTenantUsersUseCase } from "./application/use-cases/list-tenant-users.usecase";
import { CreateTenantUserUseCase } from "./application/use-cases/create-tenant-user.usecase";
import { UpdateTenantUserRoleUseCase } from "./application/use-cases/update-tenant-user-role.usecase";
import { GetTenantUseCase } from "./application/use-cases/get-tenant.usecase";
import { RequestPasswordResetUseCase } from "./application/use-cases/request-password-reset.usecase";
import { ConfirmPasswordResetUseCase } from "./application/use-cases/confirm-password-reset.usecase";
import { AuthorizeRequestContextUseCase } from "./application/use-cases/authorize-request-context.usecase";
import { TenantRoleSeederService } from "./application/services/tenant-role-seeder.service";

import { WorkspacesModule } from "../workspaces/workspaces.module";
import { GetWorkspacePermissionsUseCase } from "./public";
import { CliAgentOperations } from "./application/services/cli-agent-operations";
@Module({
  imports: [
    EnvModule.forRoot(),
    DataModule,
    KernelModule,
    forwardRef(() => PlatformModule),
    forwardRef(() => PlatformEntitlementsModule),
    forwardRef(() => WorkspacesModule),
  ],
  controllers: [
    AuthController,
    RolesController,
    PermissionsController,
    TenantsController,
    TenantAdminSessionController,
    SsoController,
    CliSsoController,
    CliAgentController,
    CliScheduledSupportController,
    RemoteMcpOAuthController,
    RemoteMcpConnectionsController,
  ],
  providers: [
    SsoRegistrationService,
    CliAgentGrantsService,
    CliScheduledSupportService,
    RemoteMcpRegistration,
    RemoteMcpIdentity,
    {
      provide: REMOTE_MCP_CRYPTO,
      useFactory: (registration: RemoteMcpRegistration) => new SsoCrypto(registration.secret),
      inject: [RemoteMcpRegistration],
    },
    { provide: CLI_GRANT_LOCK, useClass: PrismaCliGrantLock },
    SsoService,
    SsoSessionService,
    SsoEmailCodeService,
    DeliverSsoEmailCodeUseCase,
    {
      provide: SSO_EMAIL,
      useFactory: (env: EnvService, registrations: SsoRegistrationService) => {
        if (!registrations.enabled) {
          return {
            sendCode: async () => {
              throw new Error("SSO disabled");
            },
          };
        }
        if (env.EMAIL_PROVIDER !== "resend" || !env.RESEND_API_KEY || !env.RESEND_FROM) {
          throw new Error("SSO email codes require the configured Resend sender");
        }
        return new ResendSsoEmailAdapter(env.RESEND_API_KEY, env.RESEND_FROM, env.RESEND_REPLY_TO);
      },
      inject: [EnvService, SsoRegistrationService],
    },
    SsoHttpSecurity,
    { provide: SSO_STORE, useClass: PrismaSsoStore },
    {
      provide: SSO_CRYPTO,
      useFactory: (registration: SsoRegistrationService) =>
        new SsoCrypto(
          registration.enabled ? registration.encryptionKey : randomBytes(32).toString("hex")
        ),
      inject: [SsoRegistrationService],
    },
    AssociateInvitedAccountUseCase,
    { provide: INVITED_ACCOUNT_PORT, useClass: PrismaInvitedAccountAdapter },
    // Repositories - NestJS will auto-inject Prisma adapters based on @Injectable()
    PrismaUserRepository,
    PrismaTenantRepository,
    PrismaMembershipRepository,
    PrismaRefreshTokenRepository,
    PrismaPasswordResetTokenRepository,
    PrismaRoleRepository,
    PrismaRolePermissionGrantRepository,
    PrismaAuditRepository,
    PrismaOutboxAdapter,
    AuthGuard,
    CliSessionGuard,
    CliAgentOperations,
    RbacGuard,

    TenantAdminSessions,
    { provide: TENANT_ADMIN_SESSION_LOCK, useClass: PrismaTenantAdminSessionLock },

    // Security
    BcryptPasswordHasher,
    JwtTokenService,

    // Reflector
    Reflector,

    // Token bindings for DI
    {
      provide: USER_REPOSITORY_TOKEN,
      useExisting: PrismaUserRepository,
    },
    {
      provide: TENANT_REPOSITORY_TOKEN,
      useExisting: PrismaTenantRepository,
    },
    {
      provide: MEMBERSHIP_REPOSITORY_TOKEN,
      useExisting: PrismaMembershipRepository,
    },
    {
      provide: REFRESH_TOKEN_REPOSITORY_TOKEN,
      useExisting: PrismaRefreshTokenRepository,
    },
    {
      provide: PASSWORD_RESET_TOKEN_REPOSITORY_TOKEN,
      useExisting: PrismaPasswordResetTokenRepository,
    },
    {
      provide: PASSWORD_RESET_EMAIL_PORT,
      useFactory: (env: EnvService) => {
        const provider = env.EMAIL_PROVIDER;
        if (provider !== "resend") {
          throw new Error(`Unsupported email provider: ${provider}`);
        }
        return new ResendPasswordResetEmailAdapter(
          env.RESEND_API_KEY,
          env.RESEND_FROM,
          env.RESEND_REPLY_TO
        );
      },
      inject: [EnvService],
    },
    {
      provide: ROLE_REPOSITORY_TOKEN,
      useExisting: PrismaRoleRepository,
    },
    {
      provide: ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
      useExisting: PrismaRolePermissionGrantRepository,
    },
    {
      provide: PASSWORD_HASHER_TOKEN,
      useExisting: BcryptPasswordHasher,
    },
    {
      provide: TOKEN_SERVICE_TOKEN,
      useExisting: JwtTokenService,
    },
    {
      provide: AUDIT_PORT_TOKEN,
      useExisting: PrismaAuditRepository,
    },
    {
      provide: OUTBOX_PORT,
      useExisting: PrismaOutboxAdapter,
    },
    {
      provide: PERMISSION_CATALOG_PORT,
      useExisting: PermissionCatalogRegistry,
    },

    // Use Cases
    SignUpUseCase,
    SignInUseCase,
    RefreshTokenUseCase,
    SignOutUseCase,
    SwitchTenantUseCase,
    RequestPasswordResetUseCase,
    ConfirmPasswordResetUseCase,
    ListRolesUseCase,
    CreateRoleUseCase,
    UpdateRoleUseCase,
    DeleteRoleUseCase,
    GetPermissionCatalogUseCase,
    GetEffectivePermissionsUseCase,
    AuthorizeRequestContextUseCase,
    GetWorkspacePermissionsUseCase,
    GetRolePermissionsUseCase,
    UpdateRolePermissionsUseCase,
    SyncRolePermissionsFromManifestsUseCase,
    ListTenantsUseCase,
    CreateTenantUseCase,
    UpdateTenantUseCase,
    ListTenantUsersUseCase,
    CreateTenantUserUseCase,
    UpdateTenantUserRoleUseCase,
    GetTenantUseCase,
    TenantRoleSeederService,

    // Permission catalog
    PermissionCatalogRegistry,
  ],
  exports: [
    RemoteMcpIdentity,
    TenantAdminSessions,
    DeliverSsoEmailCodeUseCase,
    AssociateInvitedAccountUseCase,
    GetEffectivePermissionsUseCase,
    AuthorizeRequestContextUseCase,
    GetWorkspacePermissionsUseCase,
    Reflector,
    USER_REPOSITORY_TOKEN,
    TENANT_REPOSITORY_TOKEN,
    MEMBERSHIP_REPOSITORY_TOKEN,
    REFRESH_TOKEN_REPOSITORY_TOKEN,
    ROLE_REPOSITORY_TOKEN,
    ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
    PASSWORD_HASHER_TOKEN,
    TOKEN_SERVICE_TOKEN,
    AUDIT_PORT_TOKEN,
    PERMISSION_CATALOG_PORT,
    SignUpUseCase,
    SignInUseCase,
    RefreshTokenUseCase,
    SignOutUseCase,
    SwitchTenantUseCase,
    AuthGuard,
    CliSessionGuard,
    RbacGuard,
    TenantRoleSeederService,
    SsoSessionService,
    CliAgentOperations,
    SsoHttpSecurity,
    PrismaUserRepository,
    PrismaRoleRepository,
    PrismaMembershipRepository,
  ],
})
export class IdentityModule {}
