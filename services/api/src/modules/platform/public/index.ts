// Narrow application API without eagerly loading the Platform module graph.
export { TenantEntitlementService } from "../application/services/tenant-entitlement.service";

export { EntitlementGuard, RequireApp, RequireCapability } from "../guards/entitlement.guard";

// Entitlement configuration reuses the owning installer and its audit transaction.
export { EnableAppUseCase } from "../application/use-cases/enable-app.usecase";
export { DefaultAppProvisioner } from "../application/services/default-app-provisioner.service";
export {
  TENANT_APP_INSTALL_REPOSITORY_TOKEN,
  type TenantAppInstallRepositoryPort,
} from "../application/ports/tenant-app-install-repository.port";
