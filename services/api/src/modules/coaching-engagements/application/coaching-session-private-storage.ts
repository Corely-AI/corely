export function coachingSessionStorage(
  tenantId: string,
  workspaceId: string,
  sessionId: string,
  key: "notes" | "debrief-delivery" | "preparation-answers" | "debrief-answers"
) {
  return {
    tenantId,
    moduleId: "coaching-engagements",
    scope: "workspace:" + workspaceId + ":session:" + sessionId,
    key,
  };
}
