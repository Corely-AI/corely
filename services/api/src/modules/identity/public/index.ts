// Public application API without eagerly importing the module/controller graph.
export { GetEffectivePermissionsUseCase } from "../application/use-cases/get-effective-permissions.usecase";
export { AuthorizeRequestContextUseCase } from "../application/use-cases/authorize-request-context.usecase";
export { AssociateInvitedAccountUseCase } from "../application/use-cases/associate-invited-account.usecase";
export { StaffAccountLookupAdapter } from "../infrastructure/adapters/staff-account-lookup.adapter";
export { GetWorkspacePermissionsUseCase } from "../application/use-cases/get-workspace-permissions.usecase";
export {
  RemoteMcpIdentity,
  type RemoteMcpPrincipal,
} from "../application/services/remote-mcp-identity";
export {
  USER_REPOSITORY_TOKEN,
  type UserRepositoryPort,
} from "../application/ports/user-repository.port";
export { ActiveTenantQuery } from "../infrastructure/prisma-active-tenant.query";
export { PortalIdentityQuery } from "../infrastructure/portal-identity-query";
export { RbacGuard, RequirePermission } from "../adapters/http/rbac.guard";
export {
  CliAgentOperations,
  type CliAgentActor,
} from "../application/services/cli-agent-operations";
