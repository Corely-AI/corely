import type {
  CreateDealInput,
  UpdateDealInput,
  ListDealsOutput,
  PipelineConfig,
  DealDto,
  ActivityDto,
  ChannelDefinition,
  CreateLeadInput,
  ConvertLeadInput,
  LeadDto,
  CreateLeadOutput,
  ConvertLeadOutput,
  SequenceDto,
  CreateSequenceInput,
  UpdateSequenceInput,
  AccountDto,
  CreateAccountInput,
  CreateAccountOutput,
  UpdateAccountInput,
  ListAccountsResponse,
  AccountCustomAttributes,
  SetAccountCustomAttributesInput,
  GetDealAiInsightsOutput,
  GetDealAiRecommendationsOutput,
  DraftDealMessageInput,
  DraftDealMessageOutput,
  ActivityAiParseInput,
  ActivityAiParseOutput,
  ActivityAiExtractInput,
  ActivityAiExtractOutput,
  CommunicationAiSummarizeInput,
  CommunicationAiSummarizeOutput,
  GetCrmAiSettingsOutput,
  ListChannelTemplatesOutput,
  CreateChannelTemplateInput,
  CreateChannelTemplateOutput,
  UpdateChannelTemplateInput,
  UpdateChannelTemplateOutput,
  DeleteChannelTemplateOutput,
  GenerateChannelTemplateAiInput,
  GenerateChannelTemplateAiOutput,
  UpdateCrmAiSettingsInput,
  UpdateCrmAiSettingsOutput,
  CreateCommunicationDraftInput,
  LogCommunicationInput,
  LogMessageInput,
  LogMessageOutput,
  SendCommunicationInput,
  ListChannelsOutput,
} from "@corely/contracts";
import { PipelineConfigSchema } from "@corely/contracts";
import { apiClient } from "./api-client";
import { unwrapActivityResponse, unwrapDealResponse } from "./crm-api.utils";
import { crmActivitiesApi } from "./crm-activities-api";

export const crmApi = {
  ...crmActivitiesApi,
  async getDealPipeline(): Promise<PipelineConfig> {
    return PipelineConfigSchema.parse(await apiClient.get<unknown>("/crm/deals/pipeline"));
  },

  async createDeal(input: CreateDealInput, idempotencyKey?: string): Promise<DealDto> {
    const response = await apiClient.post<unknown>("/crm/deals", input, { idempotencyKey });
    return unwrapDealResponse(response);
  },

  async updateDeal(id: string, patch: Partial<UpdateDealInput>): Promise<DealDto> {
    const response = await apiClient.patch<unknown>(`/crm/deals/${id}`, patch);
    return unwrapDealResponse(response);
  },

  async moveDealStage(id: string, newStageId: string): Promise<DealDto> {
    const response = await apiClient.post<unknown>(`/crm/deals/${id}/move-stage`, {
      newStageId,
    });
    return unwrapDealResponse(response);
  },

  async markDealWon(id: string, wonAt?: string): Promise<DealDto> {
    const response = await apiClient.post<unknown>(`/crm/deals/${id}/mark-won`, {
      wonAt,
    });
    return unwrapDealResponse(response);
  },

  async markDealLost(id: string, lostReason?: string, lostAt?: string): Promise<DealDto> {
    const response = await apiClient.post<unknown>(`/crm/deals/${id}/mark-lost`, {
      lostReason,
      lostAt,
    });
    return unwrapDealResponse(response);
  },

  async getDeal(id: string): Promise<DealDto> {
    const response = await apiClient.get<unknown>(`/crm/deals/${id}`);
    return unwrapDealResponse(response);
  },

  async listDeals(params?: {
    partyId?: string;
    stageId?: string;
    status?: string;
    ownerUserId?: string;
    cursor?: string;
    pageSize?: number;
  }): Promise<{ deals: DealDto[]; nextCursor?: string }> {
    const queryParams = new URLSearchParams();
    if (params?.partyId) {
      queryParams.append("partyId", params.partyId);
    }
    if (params?.stageId) {
      queryParams.append("stageId", params.stageId);
    }
    if (params?.status) {
      queryParams.append("status", params.status);
    }
    if (params?.ownerUserId) {
      queryParams.append("ownerUserId", params.ownerUserId);
    }
    if (params?.cursor) {
      queryParams.append("cursor", params.cursor);
    }
    if (params?.pageSize) {
      queryParams.append("pageSize", params.pageSize.toString());
    }
    const queryString = queryParams.toString();
    const endpoint = queryString ? `/crm/deals?${queryString}` : "/crm/deals";

    const response = await apiClient.get<ListDealsOutput>(endpoint);
    return { deals: response.items, nextCursor: response.nextCursor ?? undefined };
  },

  async listChannels(): Promise<ChannelDefinition[]> {
    const response = await apiClient.get<ListChannelsOutput>("/crm/channels");
    return response.channels;
  },

  async listChannelTemplates(
    workspaceId: string,
    params?: {
      channel?: string;
      q?: string;
    }
  ): Promise<ListChannelTemplatesOutput> {
    const query = new URLSearchParams();
    if (params?.channel) {
      query.append("channel", params.channel);
    }
    if (params?.q) {
      query.append("q", params.q);
    }

    const suffix = query.toString();
    const path = suffix
      ? `/crm/workspaces/${workspaceId}/channel-templates?${suffix}`
      : `/crm/workspaces/${workspaceId}/channel-templates`;

    return apiClient.get<ListChannelTemplatesOutput>(path);
  },

  async createChannelTemplate(
    workspaceId: string,
    input: Omit<CreateChannelTemplateInput, "workspaceId">
  ): Promise<CreateChannelTemplateOutput> {
    return apiClient.post<CreateChannelTemplateOutput>(
      `/crm/workspaces/${workspaceId}/channel-templates`,
      input
    );
  },

  async updateChannelTemplate(
    workspaceId: string,
    templateId: string,
    input: Omit<UpdateChannelTemplateInput, "workspaceId" | "templateId">
  ): Promise<UpdateChannelTemplateOutput> {
    return apiClient.patch<UpdateChannelTemplateOutput>(
      `/crm/workspaces/${workspaceId}/channel-templates/${templateId}`,
      input
    );
  },

  async deleteChannelTemplate(
    workspaceId: string,
    templateId: string
  ): Promise<DeleteChannelTemplateOutput> {
    return apiClient.delete<DeleteChannelTemplateOutput>(
      `/crm/workspaces/${workspaceId}/channel-templates/${templateId}`
    );
  },

  async generateChannelTemplateAi(
    workspaceId: string,
    input: Omit<GenerateChannelTemplateAiInput, "workspaceId">
  ): Promise<GenerateChannelTemplateAiOutput> {
    return apiClient.post<GenerateChannelTemplateAiOutput>(
      `/crm/workspaces/${workspaceId}/channel-templates/ai/generate`,
      input
    );
  },

  async logMessage(input: LogMessageInput): Promise<ActivityDto> {
    const response = await apiClient.post<LogMessageOutput>(
      `/crm/deals/${input.dealId}/messages`,
      input
    );
    return response.activity;
  },

  async createCommunicationDraft(
    input: CreateCommunicationDraftInput,
    options?: { idempotencyKey?: string }
  ): Promise<ActivityDto> {
    const response = await apiClient.post<{ activity: ActivityDto }>(
      "/crm/communications/draft",
      input,
      { idempotencyKey: options?.idempotencyKey }
    );
    return response.activity;
  },

  async sendCommunication(id: string, providerKey?: string): Promise<ActivityDto> {
    const payload: Partial<SendCommunicationInput> = {};
    if (providerKey) {
      payload.providerKey = providerKey;
    }
    const response = await apiClient.post<{ activity: ActivityDto }>(
      `/crm/communications/${id}/send`,
      payload
    );
    return response.activity;
  },

  async logCommunication(
    input: LogCommunicationInput,
    options?: { idempotencyKey?: string }
  ): Promise<ActivityDto> {
    const response = await apiClient.post<{ activity: ActivityDto }>(
      "/crm/communications/log",
      input,
      { idempotencyKey: options?.idempotencyKey }
    );
    return response.activity;
  },

  async getDealAiInsights(
    dealId: string,
    params?: { refresh?: boolean }
  ): Promise<GetDealAiInsightsOutput> {
    const query = params?.refresh ? "?refresh=true" : "";
    return apiClient.get<GetDealAiInsightsOutput>(`/crm/deals/${dealId}/ai/insights${query}`);
  },

  async getDealAiRecommendations(
    dealId: string,
    params?: { refresh?: boolean }
  ): Promise<GetDealAiRecommendationsOutput> {
    const query = params?.refresh ? "?refresh=true" : "";
    return apiClient.get<GetDealAiRecommendationsOutput>(
      `/crm/deals/${dealId}/ai/recommendations${query}`
    );
  },

  async draftDealAiMessage(
    dealId: string,
    input: DraftDealMessageInput
  ): Promise<DraftDealMessageOutput> {
    return apiClient.post<DraftDealMessageOutput>(`/crm/deals/${dealId}/ai/draft-message`, input);
  },

  async parseActivityAi(input: ActivityAiParseInput): Promise<ActivityAiParseOutput> {
    return apiClient.post<ActivityAiParseOutput>("/crm/activities/ai/parse", input);
  },

  async extractActivityAi(input: ActivityAiExtractInput): Promise<ActivityAiExtractOutput> {
    return apiClient.post<ActivityAiExtractOutput>("/crm/activities/ai/extract", input);
  },

  async summarizeCommunicationAi(
    input: CommunicationAiSummarizeInput
  ): Promise<CommunicationAiSummarizeOutput> {
    return apiClient.post<CommunicationAiSummarizeOutput>("/crm/comms/ai/summarize", input);
  },

  async getCrmAiSettings(): Promise<GetCrmAiSettingsOutput> {
    return apiClient.get<GetCrmAiSettingsOutput>("/crm/ai/settings");
  },

  async updateCrmAiSettings(input: UpdateCrmAiSettingsInput): Promise<UpdateCrmAiSettingsOutput> {
    return apiClient.patch<UpdateCrmAiSettingsOutput>("/crm/ai/settings", input);
  },

  async createLead(input: CreateLeadInput): Promise<LeadDto> {
    const response = await apiClient.post<CreateLeadOutput>("/crm/leads", input);
    return response.lead;
  },

  async listLeads(params?: { status?: string }): Promise<LeadDto[]> {
    const response = await apiClient.get<{ items: LeadDto[]; nextCursor?: string | null }>(
      params?.status ? `/crm/leads?status=${params.status}` : "/crm/leads"
    );
    return response.items;
  },

  async getLead(id: string): Promise<LeadDto> {
    return await apiClient.get<LeadDto>(`/crm/leads/${id}`);
  },

  async convertLead(input: ConvertLeadInput): Promise<ConvertLeadOutput> {
    return await apiClient.post<ConvertLeadOutput>(`/crm/leads/${input.leadId}/convert`, input);
  },

  async listSequences(): Promise<SequenceDto[]> {
    return await apiClient.get<SequenceDto[]>("/crm/sequences");
  },

  async createSequence(input: CreateSequenceInput): Promise<SequenceDto> {
    return await apiClient.post<SequenceDto>("/crm/sequences", input);
  },

  async getSequence(id: string): Promise<SequenceDto> {
    return await apiClient.get<SequenceDto>(`/crm/sequences/${id}`);
  },

  async updateSequence(id: string, input: UpdateSequenceInput): Promise<SequenceDto> {
    return await apiClient.patch<SequenceDto>(`/crm/sequences/${id}`, input);
  },

  async enrollEntity(input: {
    sequenceId: string;
    entityType: "lead" | "party" | "deal";
    entityId: string;
  }): Promise<{ enrollmentId: string }> {
    return await apiClient.post<{ enrollmentId: string }>("/crm/sequences/enroll", input);
  },

  async createAccount(input: CreateAccountInput): Promise<AccountDto> {
    const response = await apiClient.post<CreateAccountOutput>("/crm/accounts", input);
    return response.account;
  },

  async updateAccount(id: string, patch: Partial<UpdateAccountInput>): Promise<AccountDto> {
    const response = await apiClient.patch<{ account: AccountDto }>(`/crm/accounts/${id}`, patch);
    return response.account;
  },

  async setAccountCustomAttributes(
    id: string,
    input: SetAccountCustomAttributesInput
  ): Promise<void> {
    await apiClient.put(`/crm/accounts/${id}/custom-attributes`, input);
  },

  async getAccountCustomAttributes(id: string): Promise<AccountCustomAttributes> {
    return await apiClient.get<AccountCustomAttributes>(`/crm/accounts/${id}/custom-attributes`);
  },

  async getAccount(id: string): Promise<AccountDto> {
    const response = await apiClient.get<{ account: AccountDto }>(`/crm/accounts/${id}`);
    return response.account;
  },

  async listAccounts(params?: {
    q?: string;
    status?: string;
    accountType?: string;
    ownerUserId?: string;
    page?: number;
    pageSize?: number;
  }): Promise<ListAccountsResponse> {
    const queryParams = new URLSearchParams();
    if (params?.q) {
      queryParams.append("q", params.q);
    }
    if (params?.status) {
      queryParams.append("status", params.status);
    }
    if (params?.accountType) {
      queryParams.append("accountType", params.accountType);
    }
    if (params?.ownerUserId) {
      queryParams.append("ownerUserId", params.ownerUserId);
    }
    if (params?.page) {
      queryParams.append("page", params.page.toString());
    }
    if (params?.pageSize) {
      queryParams.append("pageSize", params.pageSize.toString());
    }
    const qs = queryParams.toString();
    return await apiClient.get<ListAccountsResponse>(qs ? `/crm/accounts?${qs}` : "/crm/accounts");
  },
};
