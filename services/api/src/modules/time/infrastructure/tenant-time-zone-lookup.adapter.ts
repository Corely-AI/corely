import { Injectable } from "@nestjs/common";
import { PrismaTenantTimeZoneAdapter } from "../../../shared/infrastructure/time/prisma-tenant-timezone.adapter";
import type { TimeZoneLookupPort } from "../application/ports/time-timezone.port";
import { isValidTimeZone } from "../domain/time-zone";

/**
 * Workspaces carry no timezone of their own today, so the workspace's work dates use the
 * owning tenant's configured timezone (the same source Invoices time uses), falling back to UTC.
 */
@Injectable()
export class TenantTimeZoneLookupAdapter implements TimeZoneLookupPort {
  constructor(private readonly tenants: PrismaTenantTimeZoneAdapter) {}

  async timeZone(tenantId: string): Promise<string> {
    const value = await this.tenants.getTenantTimeZone(tenantId);
    return value && isValidTimeZone(value) ? value : "UTC";
  }
}
