import { EnvService } from "@corely/config";
import { Injectable, UnauthorizedException } from "@nestjs/common";
import { z } from "zod";
import {
  ServiceTokenGuard,
  type ServiceTokenRequest,
} from "../../../../shared/http/service-token.guard";

const SequenceJobTenant = z.object({ tenantId: z.string().trim().min(1) });

@Injectable()
export class CrmSequenceServiceTokenGuard extends ServiceTokenGuard {
  protected override readonly requiresConfiguredToken = true;

  constructor(env: EnvService) {
    super(env);
  }

  protected override resolveTenantId(request: ServiceTokenRequest): string | undefined {
    const headerTenantId = super.resolveTenantId(request);
    const payload = SequenceJobTenant.safeParse(request.body);
    const payloadTenantId = payload.success ? payload.data.tenantId : undefined;
    if (headerTenantId && payloadTenantId && headerTenantId !== payloadTenantId) {
      throw new UnauthorizedException("Mismatched tenant context");
    }
    return headerTenantId ?? payloadTenantId;
  }

  protected override resolveWorkspaceId(): null {
    return null;
  }
}
