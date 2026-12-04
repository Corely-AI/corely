import {
  Injectable,
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  SetMetadata,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { GetEffectivePermissionsUseCase } from "../../application/use-cases/get-effective-permissions.usecase";
import {
  computeEffectivePermissionSet,
  hasPermission,
  type EffectivePermissionSet,
} from "../../../../shared/permissions/effective-permissions";
import {
  resolveRequestContext,
  type ContextAwareRequest,
} from "../../../../shared/request-context";
import { isPlatformHostPermissionKey } from "../../application/policies/platform-permissions.policy";

export const REQUIRE_PERMISSION = "require_permission";
type PermissionRequirement = string | string[] | { anyOf: string[] };
const requestPermissionSet = Symbol("requestPermissionSet");
type RbacRequest = ContextAwareRequest & { [requestPermissionSet]?: EffectivePermissionSet };

export function hasAuthorizedPermission(request: ContextAwareRequest, permission: string) {
  const permissions = (request as RbacRequest)[requestPermissionSet];
  return permissions !== undefined && hasPermission(permissions, permission);
}

@Injectable()
export class RbacGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly permissions: GetEffectivePermissionsUseCase
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<PermissionRequirement>(REQUIRE_PERMISSION, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required) {
      return true;
    }
    const request = context.switchToHttp().getRequest<RbacRequest>();
    if (!request.user?.userId) {
      throw new ForbiddenException("User not authenticated");
    }
    // Discard a context resolved before authentication; selectors are not identity.
    const ctx = resolveRequestContext(request);
    const anyOf = typeof required === "object" && !Array.isArray(required);
    const keys = anyOf ? required.anyOf : Array.isArray(required) ? required : [required];
    if (keys.some(isPlatformHostPermissionKey) && ctx.tenantId !== null) {
      throw new ForbiddenException("Host scope required for platform permissions");
    }
    const { permissions } = await this.permissions.execute({
      ...ctx,
      workspaceId: ctx.workspaceId ?? undefined,
    });
    const grants = [
      ...permissions.allowed.map((key) => ({ key, effect: "ALLOW" as const })),
      ...permissions.denied.map((key) => ({ key, effect: "DENY" as const })),
      ...(permissions.allowAll ? [{ key: "*", effect: "ALLOW" as const }] : []),
    ];
    const effective = computeEffectivePermissionSet(grants);
    request[requestPermissionSet] = effective;
    if (anyOf) {
      if (!keys.some((key) => hasPermission(effective, key))) {
        throw new ForbiddenException(`User requires one of: ${keys.join(", ")}`);
      }
      return true;
    }
    const missing = keys.find((key) => !hasPermission(effective, key));
    if (missing) {
      throw new ForbiddenException(`User does not have permission: ${missing}`);
    }
    return true;
  }
}

export const RequirePermission = (permission: string, ...additional: string[]) =>
  SetMetadata(REQUIRE_PERMISSION, additional.length ? [permission, ...additional] : permission);

export const RequireAnyPermission = (permission: string, ...additional: string[]) =>
  SetMetadata(REQUIRE_PERMISSION, { anyOf: [permission, ...additional] });
