import type {
  CompleteMailOAuthInput,
  CompleteMailOAuthOutput,
  CreateIntegrationConnectionInput,
  DisconnectMailOAuthOutput,
  IntegrationConnectionDto,
  ListMailOAuthProvidersOutput,
  MailOAuthProvider,
  StartMailOAuthInput,
  StartMailOAuthOutput,
  ListIntegrationConnectionsOutput,
  PlatformMailAvailability,
  TestIntegrationConnectionOutput,
  UpdateIntegrationConnectionInput,
} from "@corely/contracts";
import { apiClient } from "./api-client";

export const integrationsApi = {
  async listConnections(params?: {
    workspaceId?: string;
    kind?:
      | "sumup"
      | "adyen"
      | "stripe_terminal"
      | "microsoft_graph_mail"
      | "google_gmail"
      | "resend";
  }): Promise<IntegrationConnectionDto[]> {
    const query = new URLSearchParams();
    if (params?.workspaceId) {
      query.set("workspaceId", params.workspaceId);
    }
    if (params?.kind) {
      query.set("kind", params.kind);
    }

    const suffix = query.toString();
    const path = suffix ? `/integrations/connections?${suffix}` : "/integrations/connections";
    const response = await apiClient.get<ListIntegrationConnectionsOutput>(path);
    return response.items;
  },

  async createConnection(
    input: CreateIntegrationConnectionInput
  ): Promise<IntegrationConnectionDto> {
    const response = await apiClient.post<{ connection: IntegrationConnectionDto }>(
      "/integrations/connections",
      input
    );
    return response.connection;
  },

  async updateConnection(
    id: string,
    patch: Omit<UpdateIntegrationConnectionInput, "id">
  ): Promise<IntegrationConnectionDto> {
    const response = await apiClient.patch<{ connection: IntegrationConnectionDto }>(
      `/integrations/connections/${id}`,
      patch
    );
    return response.connection;
  },

  /** Whether this tenant may send with Corely's own email configuration (Corely tenant only). */
  async platformMail(): Promise<PlatformMailAvailability> {
    return apiClient.get<PlatformMailAvailability>("/integrations/platform-mail");
  },

  /** Which sign-in providers (Gmail, Microsoft 365) the server has OAuth clients for. */
  async mailOAuthProviders(): Promise<ListMailOAuthProvidersOutput> {
    return apiClient.get<ListMailOAuthProvidersOutput>("/integrations/oauth/providers");
  },

  /** Returns the provider consent URL; the page navigates there to connect the account. */
  async startMailOAuth(
    kind: MailOAuthProvider,
    input: StartMailOAuthInput
  ): Promise<StartMailOAuthOutput> {
    return apiClient.post<StartMailOAuthOutput>(`/integrations/oauth/${kind}/start`, input);
  },

  /** Finishes a sign-in with the callback's ticket and the value the starting browser kept. */
  async completeMailOAuth(
    kind: MailOAuthProvider,
    input: CompleteMailOAuthInput
  ): Promise<CompleteMailOAuthOutput> {
    return apiClient.post<CompleteMailOAuthOutput>(`/integrations/oauth/${kind}/complete`, input);
  },

  async disconnectMailOAuth(id: string): Promise<IntegrationConnectionDto> {
    const response = await apiClient.post<DisconnectMailOAuthOutput>(
      `/integrations/oauth/connections/${id}/disconnect`,
      {}
    );
    return response.connection;
  },

  async testConnection(id: string): Promise<TestIntegrationConnectionOutput> {
    return apiClient.post<TestIntegrationConnectionOutput>(
      `/integrations/connections/${id}/test`,
      {}
    );
  },
};
