import { EnvService } from "@corely/config";
import { Injectable, UnauthorizedException } from "@nestjs/common";
import { z } from "zod";
import {
  ServiceTokenGuard,
  type ServiceTokenRequest,
} from "../../../../shared/http/service-token.guard";
const TenantPayload = z.object({ tenantId: z.string().trim().min(1) });
@Injectable()
export class CrmServiceTokenGuard extends ServiceTokenGuard {
  protected override readonly requiresConfiguredToken = true;
  constructor(env: EnvService) {
    super(env);
  }
  protected override resolveTenantId(request: ServiceTokenRequest): string | undefined {
    const header = super.resolveTenantId(request);
    const legacy = request.headers?.["x-corely-tenant-id"];
    if (legacy !== undefined && typeof legacy !== "string") {
      throw new UnauthorizedException("Invalid tenant context");
    }
    const payload = TenantPayload.safeParse(request.body);
    const values = [header, legacy, payload.success ? payload.data.tenantId : undefined].filter(
      (value): value is string => value !== undefined
    );
    if (new Set(values).size > 1) {
      throw new UnauthorizedException("Mismatched tenant context");
    }
    return values[0];
  }
  protected override resolveWorkspaceId(): null {
    return null;
  }
}
