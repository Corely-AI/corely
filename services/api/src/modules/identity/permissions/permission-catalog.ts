import { Injectable, OnModuleInit } from "@nestjs/common";
import type { PermissionGroup } from "@corely/contracts";
import { ValidationError } from "../../../shared/errors/domain-errors";
import type { PermissionCatalogPort } from "../application/ports/permission-catalog.port";
import { integrationsPermissions } from "../../integrations/integrations.permissions";
import { customizationPermissions } from "../../customization/customization.permissions";
import { identityPermissions } from "./identity.permissions";
import { salesPermissions } from "../../sales/sales.permissions";
import { accountingPermissionGroups } from "../../accounting/accounting.permissions";
import { inventoryPermissions } from "../../inventory/inventory.permissions";
import { partyPermissions } from "../../party/party.permissions";
import { crmPermissions } from "../../crm/crm.permissions";
import { formsPermissions } from "../../forms/forms.permissions";
import { portfolioPermissions } from "../../portfolio/portfolio.permissions";
import { platformPermissions } from "../../platform/platform.permissions";
import { classesPermissions } from "../../classes/policies/classes.permissions";
import { catalogPermissions } from "../../catalog/catalog.permissions";
import { timePermissions } from "../../time/time.permissions";
import { expenseClaimPermissions } from "../../expenses/expenses.permissions";
import { notificationsPermissions } from "../../notifications/notifications.permissions";
import { AppRegistry } from "../../platform/infrastructure/registries/app-registry";

const PERMISSION_KEY_REGEX = /^[a-z][a-z0-9]*(?:[.:][a-z0-9]+)*$/;

export const buildPermissionCatalog = (): PermissionGroup[] => {
  const base: PermissionGroup[] = [
    ...identityPermissions,
    ...customizationPermissions,
    ...integrationsPermissions,
    ...platformPermissions,
    ...salesPermissions,
    ...accountingPermissionGroups,
    ...inventoryPermissions,
    ...partyPermissions,
    ...crmPermissions,
    ...formsPermissions,
    ...portfolioPermissions,
    ...classesPermissions,
    ...catalogPermissions,
    ...timePermissions,
    ...expenseClaimPermissions,
    ...notificationsPermissions,
  ];

  return mergeManifestPermissions(base, buildManifestPermissionGroups());
};

const toTitleCase = (value: string) =>
  value
    .replace(/[_-]/g, " ")
    .replace(/\./g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());

const buildManifestPermissionGroups = (): PermissionGroup[] => {
  const registry = new AppRegistry();
  registry.loadManifests();

  const groups = new Map<string, PermissionGroup>();

  for (const manifest of registry.list()) {
    const permissions = manifest.permissions ?? [];
    if (!permissions.length) {
      continue;
    }

    const groupId = manifest.appId;
    const group =
      groups.get(groupId) ??
      ({
        id: groupId,
        label: manifest.name,
        permissions: [],
      } satisfies PermissionGroup);

    for (const key of permissions) {
      group.permissions.push({
        key,
        group: groupId,
        label: toTitleCase(key),
        description: `Generated from ${manifest.name} manifest`,
      });
    }

    groups.set(groupId, group);
  }

  return Array.from(groups.values());
};

const mergeManifestPermissions = (
  base: PermissionGroup[],
  manifests: PermissionGroup[]
): PermissionGroup[] => {
  const existingKeys = new Set(
    base.flatMap((group) => group.permissions.map((permission) => permission.key))
  );

  const groupMap = new Map<string, PermissionGroup>(
    base.map((group) => [group.id, { ...group, permissions: [...group.permissions] }])
  );

  for (const manifestGroup of manifests) {
    const existingGroup = groupMap.get(manifestGroup.id);
    const target =
      existingGroup ??
      ({
        id: manifestGroup.id,
        label: manifestGroup.label,
        permissions: [],
      } satisfies PermissionGroup);

    for (const permission of manifestGroup.permissions) {
      if (existingKeys.has(permission.key)) {
        continue;
      }
      existingKeys.add(permission.key);
      target.permissions.push(permission);
    }

    if (existingGroup || target.permissions.length > 0) {
      groupMap.set(target.id, target);
    }
  }

  return Array.from(groupMap.values());
};

const normalizeCatalog = (catalog: PermissionGroup[]): PermissionGroup[] => {
  return catalog
    .map((group) => ({
      ...group,
      permissions: [...group.permissions].sort((a, b) => a.key.localeCompare(b.key)),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
};

export const validatePermissionCatalog = (catalog: PermissionGroup[]): void => {
  const seenKeys = new Set<string>();

  for (const group of catalog) {
    if (!group.id || !group.label) {
      throw new ValidationError("Permission groups require id and label");
    }
    if (!group.permissions || group.permissions.length === 0) {
      throw new ValidationError(`Permission group ${group.id} must have at least one permission`);
    }

    for (const permission of group.permissions) {
      if (!permission.key || !PERMISSION_KEY_REGEX.test(permission.key)) {
        throw new ValidationError(`Invalid permission key: ${permission.key}`);
      }
      if (permission.group !== group.id) {
        throw new ValidationError(
          `Permission ${permission.key} has mismatched group ${permission.group} for ${group.id}`
        );
      }
      if (seenKeys.has(permission.key)) {
        throw new ValidationError(`Duplicate permission key: ${permission.key}`);
      }
      seenKeys.add(permission.key);
    }
  }
};

@Injectable()
export class PermissionCatalogRegistry implements PermissionCatalogPort, OnModuleInit {
  private readonly catalog: PermissionGroup[];

  constructor() {
    const built = buildPermissionCatalog();
    validatePermissionCatalog(built);
    this.catalog = normalizeCatalog(built);
  }

  onModuleInit() {
    // Validation runs in constructor; this hook keeps intent explicit.
  }

  getCatalog(): PermissionGroup[] {
    return this.catalog;
  }
}
