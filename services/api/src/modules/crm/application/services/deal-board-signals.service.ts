import { Inject, Injectable } from "@nestjs/common";
import { type DealBoardSignal, type DealBoardSignalsInput } from "@corely/contracts";
import { PARTY_QUERY_PORT, type PartyQueryPort } from "../../../party/public";
import { ACTIVITY_REPO_PORT, type ActivityRepoPort } from "../ports/activity-repository.port";
import { DEAL_REPO_PORT, type DealRepoPort } from "../ports/deal-repository.port";

@Injectable()
export class DealBoardSignalsService {
  constructor(
    @Inject(DEAL_REPO_PORT) private readonly deals: DealRepoPort,
    @Inject(ACTIVITY_REPO_PORT) private readonly activities: ActivityRepoPort,
    @Inject(PARTY_QUERY_PORT) private readonly parties: PartyQueryPort
  ) {}

  async read(
    tenantId: string,
    input: DealBoardSignalsInput,
    permissions: { parties: boolean; activities: boolean }
  ): Promise<{ items: DealBoardSignal[] }> {
    const records = await this.deals.findBoardCardRecords(
      tenantId,
      input.pipelineId,
      input.dealIds
    );
    if (!records.length) {
      return { items: [] };
    }

    const partyIds = [...new Set(records.map(({ partyId }) => partyId))];
    const orgIds = [
      ...new Set([...partyIds, ...records.flatMap(({ companyId }) => companyId ?? [])]),
    ];
    const [people, organizations, activityRows] = await Promise.all([
      permissions.parties
        ? this.parties.listSalesIdentities(
            tenantId,
            {
              kind: "INDIVIDUAL",
              pageSize: partyIds.length,
            },
            { restrictIds: partyIds }
          )
        : undefined,
      permissions.parties
        ? this.parties.listSalesIdentities(
            tenantId,
            {
              kind: "ORGANIZATION",
              pageSize: orgIds.length,
            },
            { restrictIds: orgIds }
          )
        : undefined,
      permissions.activities
        ? this.activities.dealBoardActivity(
            tenantId,
            records.map(({ id }) => id),
            permissions.parties
          )
        : undefined,
    ]);

    const names = new Map(
      [...(people?.items ?? []), ...(organizations?.items ?? [])].map(({ id, displayName }) => [
        id,
        displayName,
      ])
    );
    const activities = new Map(activityRows?.map((row) => [row.dealId, row]));
    return {
      items: records.map(({ id, partyId, companyId }) => {
        const row = activities.get(id);
        return {
          dealId: id,
          customerName:
            (companyId ? names.get(companyId) : undefined) ?? names.get(partyId) ?? null,
          activity: permissions.activities
            ? {
                next: row?.dueAt ? { subject: row.subject, dueAt: row.dueAt.toISOString() } : null,
                lastAt: row?.lastAt.toISOString() ?? null,
              }
            : null,
        };
      }),
    };
  }
}
