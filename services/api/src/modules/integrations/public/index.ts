// Narrow public interface for owning modules; it does not load the module/controller graph.
export {
  WorkspaceIntegrationConnections,
  type WorkspaceConnectionDescriptor,
  type SaveWorkspaceConnectionInput,
} from "../application/services/workspace-integration-connections.service";
export { IntegrationSecretsService } from "../infrastructure/secrets/integration-secrets.service";
