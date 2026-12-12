import { Inject, Injectable } from "@nestjs/common";
import {
  CrmSearchQuerySchema,
  CrmSearchKindSchema,
  type CrmNavigationTarget,
  type CrmSearchQuery,
  type CrmSearchHit,
} from "@corely/contracts";
import { ForbiddenError, NotFoundError, type UseCaseContext } from "@corely/kernel";
import { PARTY_QUERY_PORT, type PartyQueryPort } from "../../../party/public";
import { CRM_SEARCH_RECORDS, type CrmSearchRecordsPort } from "../ports/crm-search-records.port";
import { CrmSearchAccessService } from "./crm-search-access.service";
import { CrmNavigationService } from "./crm-navigation.service";
import { DealPipelineService } from "../deal-pipeline.service";
import { DealViewsService } from "./deal-views.service";
import { navigationKey, rankCrmRecord } from "../../domain/crm-search-rank";
function namedCandidates<T extends { id?: string; name?: string }>(
  rows: T[],
  query: string,
  limit: number
) {
  const q = query.toLowerCase();
  const score = (name: string) =>
    name.toLowerCase() === q ? 0 : name.toLowerCase().startsWith(q) ? 1 : 2;
  const matches = rows.filter((row) => row.name.toLowerCase().includes(q));
  matches.sort(
    (a, b) =>
      score(a.name) - score(b.name) ||
      a.name.localeCompare(b.name, "en") ||
      a.id.localeCompare(b.id, "en")
  );
  return { items: matches.slice(0, limit), hasMore: matches.length >= limit };
}
@Injectable()
export class CrmSearchService {
  constructor(
    private readonly access: CrmSearchAccessService,
    private readonly navigation: CrmNavigationService,
    @Inject(PARTY_QUERY_PORT) private readonly parties: PartyQueryPort,
    @Inject(CRM_SEARCH_RECORDS) private readonly records: CrmSearchRecordsPort,
    private readonly pipelines: DealPipelineService,
    private readonly views: DealViewsService
  ) {}
  async search(raw: CrmSearchQuery, ctx: UseCaseContext) {
    const query = CrmSearchQuerySchema.parse(raw);
    const authority = await this.access.current(ctx);
    const targets: CrmNavigationTarget[] = [];
    const candidateLimit = query.limit + 1;
    const kinds = query.type ? [query.type] : CrmSearchKindSchema.options;
    for (const kind of kinds) {
      if (!this.access.permits(kind, authority)) {
        continue;
      }
      if (kind === "PEOPLE" || kind === "COMPANIES") {
        const ids = await this.parties.searchSalesIdentityIds(
          ctx.tenantId,
          kind === "PEOPLE" ? "INDIVIDUAL" : "ORGANIZATION",
          query.q,
          candidateLimit
        );
        targets.push(...ids.map((id) => ({ type: kind, id })));
      } else if (kind === "LEADS" || kind === "DEALS" || kind === "NOTES") {
        const ids = await this.records.candidates(
          ctx.tenantId,
          kind,
          query.q,
          candidateLimit,
          authority
        );
        targets.push(...ids.map((id) => ({ type: kind, id })));
      } else if (kind === "PIPELINES") {
        const matches = namedCandidates(
          (await this.pipelines.list(ctx.tenantId)).items.filter((row) => !row.isArchived),
          query.q,
          candidateLimit
        );
        targets.push(...matches.items.map((row) => ({ type: "PIPELINES" as const, id: row.id })));
      } else if (kind === "DEAL_VIEWS") {
        const matches = namedCandidates(
          (await this.views.list(ctx)).items,
          query.q,
          candidateLimit
        );
        targets.push(
          ...matches.items.map((row) => ({
            type: "DEAL_VIEWS" as const,
            id: row.id,
            visibility: row.visibility,
          }))
        );
      } else if ("crm".includes(query.q.toLowerCase())) {
        targets.push({ type: "DASHBOARD" });
      }
    }
    const ranked: { score: number; hit: CrmSearchHit }[] = [];
    for (const target of targets) {
      try {
        const record = await this.navigation.resolve(target, ctx, undefined, authority);
        const rankedRecord = rankCrmRecord(record, query.q);
        if (rankedRecord) {
          ranked.push(rankedRecord);
        }
      } catch (error) {
        if (!(error instanceof ForbiddenError || error instanceof NotFoundError)) {
          throw error;
        }
      }
    }
    const current = await this.access.current(ctx);
    const allowed = ranked.filter(
      ({ hit }) =>
        this.access.permits(hit.target.type, current) &&
        !(hit.target.type === "NOTES" && authority.parties !== current.parties)
    );
    allowed.sort(
      (a, b) =>
        a.score - b.score ||
        a.hit.title.localeCompare(b.hit.title, "en") ||
        navigationKey(a.hit.target).localeCompare(navigationKey(b.hit.target), "en")
    );
    return {
      items: allowed.slice(0, query.limit).map(({ hit }) => hit),
      hasMore: allowed.length > query.limit,
    };
  }
}
