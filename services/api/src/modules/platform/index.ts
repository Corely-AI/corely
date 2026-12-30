/**
 * Platform Module
 * Apps + Templates + Packs Tenant Entitlements & Server-Driven Menu
 */

export { PlatformModule } from "./platform.module";
export { EntitlementGuard, RequireApp, RequireCapability } from "./guards/entitlement.guard";
export {
  WorkspaceCapabilityGuard,
  RequireWorkspaceCapability,
} from "./guards/workspace-capability.guard";
export { TenantEntitlementService } from "./application/services/tenant-entitlement.service";
export { MenuBuilderService } from "./application/services/menu-builder.service";
export { MenuComposerService } from "./application/services/menu-composer.service";
export { WorkspaceTemplateService } from "./application/services/workspace-template.service";
export { platformPermissions } from "./platform.permissions";

// Export tokens for dependency injection
export { APP_REGISTRY_TOKEN } from "./application/ports/app-registry.port";
export { TENANT_APP_INSTALL_REPOSITORY_TOKEN } from "./application/ports/tenant-app-install-repository.port";
export { WorkspaceExperienceResolverService } from "./application/services/workspace-experience-resolver.service";
