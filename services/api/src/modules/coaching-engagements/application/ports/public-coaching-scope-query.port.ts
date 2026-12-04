type CoachingScope = { tenantId: string; workspaceId: string };

export abstract class PublicCoachingScopeQuery {
  abstract findEngagementScope(engagementId: string): Promise<CoachingScope | null>;
  abstract findSessionScope(sessionId: string): Promise<CoachingScope | null>;
}
