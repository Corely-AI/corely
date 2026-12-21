// Narrow public interface for owning modules; it does not load the module/controller graph.
export {
  WorkspaceIntegrationConnections,
  type WorkspaceConnectionDescriptor,
  type SaveWorkspaceConnectionInput,
} from "../application/services/workspace-integration-connections.service";
export {
  GoogleCalendarConnection,
  type GoogleCalendarAccountScope,
} from "../infrastructure/oauth/google-calendar-connection";
export { GoogleCalendarMeetings } from "../infrastructure/providers/google-calendar-meetings";
