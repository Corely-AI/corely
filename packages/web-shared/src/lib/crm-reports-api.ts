import {
  CrmOperationalReportSchema,
  DealBoardGuidanceSchema,
  type DealBoardGuidanceInput,
  CrmFollowUpProposalSchema,
  CrmFollowUpResultSchema,
  CrmFollowUpRuleSchema,
  type CrmReportQuery,
  type CrmFollowUpProposal,
  type SetCrmFollowUpRule,
} from "@corely/contracts";
import { apiClient } from "./api-client";
const request = (path: string, method: string, body?: unknown, signal?: AbortSignal) =>
  apiClient.request<unknown>(
    "/crm/reports" + path,
    { method, ...(body ? { body: JSON.stringify(body) } : {}) },
    { signal }
  );
export const crmReportsApi = {
  async report(query: CrmReportQuery, signal?: AbortSignal) {
    return CrmOperationalReportSchema.parse(
      await request("/operational?" + new URLSearchParams(query), "GET", undefined, signal)
    );
  },
  async boardGuidance(input: DealBoardGuidanceInput, signal?: AbortSignal) {
    return DealBoardGuidanceSchema.parse(
      await request("/deal-board/guidance", "POST", input, signal)
    );
  },
  async review(
    input: { dealId: string; subject: string; dueAt: string },
    signal?: AbortSignal,
    origin: "report" | "board" = "report"
  ) {
    return CrmFollowUpProposalSchema.parse(
      await request(
        (origin === "board" ? "/deal-board" : "") + "/follow-ups/review",
        "POST",
        input,
        signal
      )
    );
  },
  async apply(
    proposal: CrmFollowUpProposal,
    signal?: AbortSignal,
    origin: "report" | "board" = "report"
  ) {
    return CrmFollowUpResultSchema.parse(
      await request(
        (origin === "board" ? "/deal-board" : "") + "/follow-ups/apply",
        "POST",
        { proposal, confirmed: true },
        signal
      )
    );
  },
  async rule(signal?: AbortSignal) {
    return CrmFollowUpRuleSchema.parse(await request("/follow-up-rule", "GET", undefined, signal));
  },
  async saveRule(input: SetCrmFollowUpRule, signal?: AbortSignal) {
    return CrmFollowUpRuleSchema.parse(await request("/follow-up-rule", "POST", input, signal));
  },
};
