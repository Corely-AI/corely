/** Resolves the timezone that defines work dates for a workspace. */
export interface TimeZoneLookupPort {
  timeZone(tenantId: string, workspaceId: string): Promise<string>;
}
export const TIME_ZONE_LOOKUP = Symbol("TIME_ZONE_LOOKUP");
