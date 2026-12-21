import {
  CrmEmailPermissionSchema,
  CrmSegmentDetailSchema,
  CrmSegmentListSchema,
  SegmentAssignmentPageSchema,
  CrmSuppressionPageSchema,
  CrmSuppressionSchema,
  type AddCrmSuppression,
  type AddSegmentPerson,
  type CreateCrmSegment,
  type CrmSuppressionReason,
  type RemoveCrmSuppression,
  type SetCrmEmailPermission,
} from "@corely/contracts";
import { apiClient } from "./api-client";

const encode = encodeURIComponent;

/** Saved contact segments, email permission and the suppression list. */
export const crmAudienceApi = {
  async emailPermission(partyId: string) {
    return CrmEmailPermissionSchema.parse(
      await apiClient.get<unknown>(`/crm/identities/${encode(partyId)}/email-permission`)
    );
  },
  async setEmailPermission(partyId: string, input: SetCrmEmailPermission) {
    return CrmEmailPermissionSchema.parse(
      await apiClient.put<unknown>(`/crm/identities/${encode(partyId)}/email-permission`, input)
    );
  },
  async addPerson(segmentId: string, input: AddSegmentPerson) {
    return apiClient.post<{ added: boolean }>(`/crm/segments/${encode(segmentId)}/people`, input);
  },
  async assignmentOptions(cursor?: string) {
    const query = cursor ? "?cursor=" + encode(cursor) : "";
    return SegmentAssignmentPageSchema.parse(
      await apiClient.get<unknown>("/crm/segments/assignment-options" + query)
    );
  },
  async segments() {
    return CrmSegmentListSchema.parse(await apiClient.get<unknown>("/crm/segments"));
  },
  async segment(id: string) {
    return CrmSegmentDetailSchema.parse(
      await apiClient.get<unknown>(`/crm/segments/${encode(id)}`)
    );
  },
  async createSegment(input: CreateCrmSegment) {
    return CrmSegmentDetailSchema.parse(await apiClient.post<unknown>("/crm/segments", input));
  },
  async suppressions(input: {
    q?: string;
    reason?: CrmSuppressionReason;
    cursor?: string;
    pageSize?: number;
  }) {
    const query = new URLSearchParams({ pageSize: String(input.pageSize ?? 50) });
    if (input.q?.trim()) {
      query.set("q", input.q.trim());
    }
    if (input.reason) {
      query.set("reason", input.reason);
    }
    if (input.cursor) {
      query.set("cursor", input.cursor);
    }
    return CrmSuppressionPageSchema.parse(
      await apiClient.get<unknown>(`/crm/suppressions?${query}`)
    );
  },
  async addSuppression(input: AddCrmSuppression) {
    return CrmSuppressionSchema.parse(await apiClient.post<unknown>("/crm/suppressions", input));
  },
  async removeSuppression(id: string, input: RemoveCrmSuppression) {
    await apiClient.post<unknown>(`/crm/suppressions/${encode(id)}/remove`, input);
  },
};
