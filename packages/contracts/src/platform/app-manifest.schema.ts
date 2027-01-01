import { z } from "zod";
import { AppDirectoryDescriptorSchema, AppDirectoryEntrySchema } from "./app-directory.schema";
import { AppLaunchDescriptorSchema, AppCatalogLaunchSchema } from "./app-launch.schema";
import { AllowedSurfacesSchema } from "./surface.schema";
import { AllowedVerticalsSchema } from "./experience-targeting.schema";
import { OperationalExperienceContributionSchema } from "./operational-package.schema";

/**
 * Menu Contribution - Defines a menu item contributed by an app
 */
export const MenuContributionSchema = z.object({
  id: z.string().describe("Stable unique identifier for this menu item"),
  scope: z.enum(["web", "pos", "both"]).describe("Which UI scope this item appears in"),
  section: z.string().describe("Section/category (finance, ops, sales, admin, settings, etc.)"),
  labelKey: z.string().describe("i18n translation key"),
  defaultLabel: z.string().describe("Default label if translation not available"),
  route: z.string().optional().describe("Web app route path"),
  screen: z.string().optional().describe("POS screen identifier"),
  icon: z.string().describe("Icon identifier (e.g., FileText, Users, Package)"),
  order: z.number().describe("Display order within section (lower = earlier)"),
  allowedSurfaces: AllowedSurfacesSchema.optional().describe(
    "Surface IDs where this menu item is allowed"
  ),
  allowedVerticals: AllowedVerticalsSchema.optional().describe(
    "POS vertical IDs where this menu item is allowed"
  ),
  requiresApps: z.array(z.string()).optional().describe("Required app IDs"),
  requiresCapabilities: z.array(z.string()).optional().describe("Required capability strings"),
  requiresPermissions: z.array(z.string()).optional().describe("Required RBAC permission keys"),
  accessAnyOf: z
    .array(
      z.object({
        permission: z.string().min(1),
        app: z.string().min(1).optional(),
      })
    )
    .min(1)
    .optional()
    .describe("At least one permission and its optional app requirement"),
  tags: z.array(z.string()).optional().describe("Search tags"),
  exact: z.boolean().optional().describe("Match route exactly"),
});

export type MenuContribution = z.infer<typeof MenuContributionSchema>;

/**
 * App Manifest - Complete definition of an app/module
 */
export const AppManifestSchema = z.object({
  appId: z.string().describe('Stable unique app identifier (e.g., "invoices", "inventory")'),
  name: z.string().describe("Human-readable app name"),
  tier: z.number().min(0).max(7).describe("Complexity tier (0-7, where 0 is simplest)"),
  version: z.string().describe('Semantic version (e.g., "1.0.0")'),
  description: z.string().optional().describe("App description"),
  dependencies: z.array(z.string()).describe("App IDs this app depends on"),
  allowedSurfaces: AllowedSurfacesSchema.optional().describe(
    "Surface IDs where this app is allowed"
  ),
  allowedVerticals: AllowedVerticalsSchema.optional().describe(
    "POS vertical IDs where this app is allowed"
  ),
  capabilities: z
    .array(z.string())
    .describe("Fine-grained capability strings provided by this app"),
  permissions: z.array(z.string()).describe("RBAC permission keys used by this app"),
  menu: z.array(MenuContributionSchema).describe("Menu contributions from this app"),
  launch: AppLaunchDescriptorSchema.optional(),
  directory: AppDirectoryDescriptorSchema.optional(),
  operationalExperiences: z.array(OperationalExperienceContributionSchema).optional(),
  settingsSchema: z.any().optional().describe("JSON Schema for tenant-specific app settings"),

  // Entitlement & Features
  entitlement: z
    .object({
      enabledFeatureKey: z.string().optional().describe("Feature key that controls app enablement"),
      defaultEnabled: z.boolean().optional().describe("Whether enabled by default"),
    })
    .optional(),

  features: z
    .array(
      z.object({
        key: z.string(),
        type: z.enum(["boolean", "number", "string", "json"]),
        defaultValue: z.unknown(),
        title: z.string().optional(),
        description: z.string().optional(),
        category: z.string().optional(),
        constraints: z
          .object({
            min: z.number().optional(),
            max: z.number().optional(),
            enum: z.array(z.string()).optional(),
          })
          .optional(),
        tenantOverridable: z.boolean().optional().default(true),
      })
    )
    .optional(),
});

export type AppManifest = z.infer<typeof AppManifestSchema>;

/**
 * App Catalog Item - Lightweight app listing item
 */
export const AppCatalogItemSchema = z.object({
  appId: z.string(),
  name: z.string(),
  tier: z.number(),
  version: z.string(),
  description: z.string().optional(),
  dependencies: z.array(z.string()),
  launch: AppCatalogLaunchSchema.optional(),
  directory: AppDirectoryEntrySchema.optional(),
  enabled: z.boolean().optional().describe("Enabled status (only in tenant context)"),
});

export type AppCatalogItem = z.infer<typeof AppCatalogItemSchema>;

/** Optional entry to the retained host administration UI; never a grant to mutate. */
export const AppManagementLinkSchema = z.object({
  path: z
    .string()
    .regex(/^\/settings\/tenants\/[^/?#]+$/)
    .optional(),
});
export type AppManagementLink = z.infer<typeof AppManagementLinkSchema>;

/** Administrative target only; it never changes authenticated request authority. */
export const AppCatalogQuerySchema = z.object({ forTenantId: z.string().min(1).optional() });

export const UpdateTenantAppEnablementSchema = z.object({
  enabled: z.boolean(),
  cascade: z.boolean().optional().default(false),
  expectedDependents: z.array(z.string().min(1)).optional(),
});
export type UpdateTenantAppEnablement = z.infer<typeof UpdateTenantAppEnablementSchema>;

export const AppDependencyConflictSchema = z.object({
  dependents: z.array(z.string()),
  approvalChanged: z.boolean().optional(),
});

/**
 * Tenant App Install - Tenant-specific app installation record
 */
export const TenantAppInstallSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  appId: z.string(),
  enabled: z.boolean(),
  installedVersion: z.string(),
  configJson: z.string().nullable(),
  enabledAt: z.date().nullable(),
  enabledByUserId: z.string().nullable(),
  disabledAt: z.date().nullable(),
  disabledByUserId: z.string().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type TenantAppInstall = z.infer<typeof TenantAppInstallSchema>;

/**
 * Enable App Input
 */
export const EnableAppInputSchema = z.object({
  appId: z.string().min(1, "App ID is required"),
});

export type EnableAppInput = z.infer<typeof EnableAppInputSchema>;

/**
 * Disable App Input
 */
export const DisableAppInputSchema = z.object({
  appId: z.string().min(1, "App ID is required"),
  force: z
    .boolean()
    .optional()
    .default(false)
    .describe("Force disable even if other apps depend on it"),
});

export type DisableAppInput = z.infer<typeof DisableAppInputSchema>;

/**
 * Enable App Response
 */
export const EnableAppResponseSchema = z.object({
  appId: z.string(),
  enabledDependencies: z.array(z.string()).describe("Dependencies that were also enabled"),
});

export type EnableAppResponse = z.infer<typeof EnableAppResponseSchema>;
