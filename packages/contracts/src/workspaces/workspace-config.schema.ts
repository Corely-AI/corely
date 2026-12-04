import { z } from "zod";
import { AppLaunchIdSchema } from "../platform/app-launch.schema";
import { MenuItemSchema } from "../platform/menu.schema";
import { SurfaceIdSchema } from "../platform/surface.schema";
import { PosVerticalIdSchema } from "../platform/experience-targeting.schema";
import { WorkspaceKindSchema, WorkspaceMembershipRoleSchema } from "./workspace.types";
import {
  OperationalPackageSchema,
  WorkspacePackageIdSchema,
} from "../platform/operational-package.schema";
import { GetMenuQuerySchema } from "../platform/menu.schema";

export const GetWorkspaceConfigQuerySchema = GetMenuQuerySchema.extend({
  packageId: WorkspacePackageIdSchema.optional(),
});

export const WorkspaceCapabilitiesSchema = z.object({
  "workspace.multiUser": z.boolean(),
  "workspace.rbac": z.boolean(),
  approvals: z.boolean(),
  "invoices.advanced": z.boolean(),
  "sales.quotes": z.boolean(),
  "sales.projects": z.boolean(),
  "time.tracking": z.boolean(),
  "purchasing.purchaseOrders": z.boolean(),
  "purchasing.supplierPortal": z.boolean(),
  "inventory.basic": z.boolean(),
  "catalog.basic": z.boolean(),
  "inventory.warehouses": z.boolean(),
  "inventory.serialTracking": z.boolean(),
  "import.basic": z.boolean(),
  "finance.costCenters": z.boolean(),
  "finance.budgeting": z.boolean(),
  "finance.multiCurrency": z.boolean(),
  "tax.vatReporting": z.boolean(),
  "tax.profiles": z.boolean(),
  "crm.advanced": z.boolean(),
  "party.customers": z.boolean().optional(),
  "knowledge.procedures": z.boolean().optional(),
  "marketing.basic": z.boolean(),
  "sign.templates": z.boolean().optional(),
  "booking.basic": z.boolean(),
  "booking.advanced": z.boolean(),
  "pos.basic": z.boolean(),
  "pos.multiRegister": z.boolean(),
  "ai.copilot": z.boolean(),
  "platform.apiAccess": z.boolean(),
  "platform.webhooks": z.boolean(),
  "platform.customFields": z.boolean(),
});

export type WorkspaceCapabilities = z.infer<typeof WorkspaceCapabilitiesSchema>;
export type WorkspaceCapabilityKey = keyof WorkspaceCapabilities;

export const WorkspaceTerminologySchema = z.object({
  partyLabel: z.string(),
  partyLabelPlural: z.string(),
  invoiceLabel: z.string(),
  invoiceLabelPlural: z.string(),
  quoteLabel: z.string(),
  quoteLabelPlural: z.string(),
  projectLabel: z.string(),
  projectLabelPlural: z.string(),
  expenseLabel: z.string(),
  expenseLabelPlural: z.string(),
});

export type WorkspaceTerminology = z.infer<typeof WorkspaceTerminologySchema>;

export const WorkspaceDashboardWidgetSchema = z.object({
  id: z.string(),
  titleKey: z.string(),
  defaultTitle: z.string(),
  widgetType: z.string(),
  order: z.number(),
  size: z.string(),
  config: z.record(z.string(), z.unknown()).optional(),
});

export type WorkspaceDashboardWidget = z.infer<typeof WorkspaceDashboardWidgetSchema>;

export const WorkspaceNavigationItemSchema = MenuItemSchema.extend({
  requiredCapabilities: z.array(z.string()).optional(),
});

export type WorkspaceNavigationItem = z.infer<typeof WorkspaceNavigationItemSchema>;

export const WorkspaceNavigationGroupSchema = z.object({
  id: z.string(),
  labelKey: z.string(),
  defaultLabel: z.string(),
  order: z.number(),
  items: z.array(WorkspaceNavigationItemSchema),
});

export type WorkspaceNavigationGroup = z.infer<typeof WorkspaceNavigationGroupSchema>;

export const WorkspaceNavigationSchema = z.object({
  groups: z.array(WorkspaceNavigationGroupSchema),
});

export type WorkspaceNavigation = z.infer<typeof WorkspaceNavigationSchema>;

export const WorkspaceConfigSchema = z.object({
  launchId: AppLaunchIdSchema.optional(),
  workspaceId: z.string(),
  surfaceId: SurfaceIdSchema,
  verticalId: PosVerticalIdSchema.nullable().optional(),
  kind: WorkspaceKindSchema,
  capabilities: WorkspaceCapabilitiesSchema,
  terminology: WorkspaceTerminologySchema,
  navigation: WorkspaceNavigationSchema,
  home: z.object({
    widgets: z.array(WorkspaceDashboardWidgetSchema),
  }),
  currentUser: z.object({
    membershipRole: WorkspaceMembershipRoleSchema,
    isWorkspaceAdmin: z.boolean(),
  }),
  computedAt: z.string(),
  operationalPackage: OperationalPackageSchema.optional(),
});

export type WorkspaceConfig = z.infer<typeof WorkspaceConfigSchema>;
