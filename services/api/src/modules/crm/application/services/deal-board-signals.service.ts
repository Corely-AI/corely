import { Inject, Injectable, Logger } from "@nestjs/common";
import { type DealBoardSignal, type DealBoardSignalsInput } from "@corely/contracts";
import { PARTY_QUERY_PORT, type PartyQueryPort } from "../../../party/public";
import { ACTIVITY_REPO_PORT, type ActivityRepoPort } from "../ports/activity-repository.port";
import { DEAL_REPO_PORT, type DealRepoPort } from "../ports/deal-repository.port";

@Injectable()
export class DealBoardSignalsService {
  private readonly logger = new Logger(DealBoardSignalsService.name);

  constructor(
    @Inject(DEAL_REPO_PORT) private readonly deals: DealRepoPort,
    @Inject(ACTIVITY_REPO_PORT) private readonly activities: ActivityRepoPort,
    @Inject(PARTY_QUERY_PORT) private readonly parties: PartyQueryPort
  ) {}

  async read(
    tenantId: string,
    input: DealBoardSignalsInput,
    permissions: { parties: boolean; activities: boolean; activityParties?: boolean }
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
    const [people, organizations, activityRows] = await Promise.allSettled([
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
            permissions.activityParties ?? permissions.parties
          )
        : undefined,
    ]);
    if (people.status === "rejected" || organizations.status === "rejected") {
      this.logger.warn("Could not load customer names for deal board cards");
    }
    if (activityRows.status === "rejected") {
      this.logger.warn("Could not load activity signals for deal board cards");
    }

    const names = new Map(
      [people, organizations]
        .flatMap((result) => (result.status === "fulfilled" ? (result.value?.items ?? []) : []))
        .map(({ id, displayName }) => [id, displayName])
    );
    const activities =
      activityRows.status === "fulfilled" && activityRows.value
        ? new Map(activityRows.value.map((row) => [row.dealId, row]))
        : undefined;
    return {
      items: records.map(({ id, partyId, companyId }) => {
        const row = activities?.get(id);
        return {
          dealId: id,
          customerName:
            (companyId ? names.get(companyId) : undefined) ?? names.get(partyId) ?? null,
          activity: activities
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
