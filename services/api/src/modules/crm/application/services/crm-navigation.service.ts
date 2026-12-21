import { Inject, Injectable } from "@nestjs/common";
import { CrmNavigationTargetSchema, type CrmNavigationTarget } from "@corely/contracts";
import {
  ForbiddenError,
  NotFoundError,
  type UseCaseContext,
  type TransactionContext,
} from "@corely/kernel";
import { PARTY_QUERY_PORT, type PartyQueryPort } from "../../../party/public";
import { DEAL_REPO_PORT, type DealRepoPort } from "../ports/deal-repository.port";
import { LEAD_REPO_PORT, type LeadRepoPort } from "../ports/lead-repository.port";
import { CrmNotesService } from "./crm-notes.service";
import { DealViewsService } from "./deal-views.service";
import { DealPipelineService } from "../deal-pipeline.service";
import { type CrmSearchAccess, CrmSearchAccessService } from "./crm-search-access.service";
import type { ResolvedCrmRecord } from "../../domain/crm-search-rank";
const route = (type: string, id: string) => "/crm/" + type + "/" + encodeURIComponent(id);
@Injectable()
export class CrmNavigationService {
  constructor(
    private readonly access: CrmSearchAccessService,
    @Inject(PARTY_QUERY_PORT) private readonly parties: PartyQueryPort,
    @Inject(DEAL_REPO_PORT) private readonly deals: DealRepoPort,
    @Inject(LEAD_REPO_PORT) private readonly leads: LeadRepoPort,
    private readonly notes: CrmNotesService,
    private readonly views: DealViewsService,
    private readonly pipelines: DealPipelineService
  ) {}
  async resolve(
    raw: CrmNavigationTarget,
    ctx: UseCaseContext,
    tx?: TransactionContext,
    verified?: CrmSearchAccess
  ): Promise<ResolvedCrmRecord> {
    const target = CrmNavigationTargetSchema.parse(raw);
    const access = verified ?? (await this.access.target(ctx, target, tx));
    if (
      access.actor.tenantId !== ctx.tenantId ||
      access.actor.workspaceId !== ctx.workspaceId ||
      access.actor.userId !== ctx.userId ||
      !this.access.permits(target.type, access)
    ) {
      throw new ForbiddenError("Current record access is required");
    }
    let title: string,
      subtitle: string | null = null,
      href: string,
      terms: string[] = [];
    if (target.type === "PEOPLE" || target.type === "COMPANIES") {
      const row = await this.parties.getSalesIdentity(ctx.tenantId, target.id, tx);
      if (
        !row ||
        row.archivedAt ||
        row.mergedIntoPartyId ||
        row.kind !== (target.type === "PEOPLE" ? "INDIVIDUAL" : "ORGANIZATION")
      ) {
        throw new NotFoundError("Record not found");
      }
      title = row.displayName;
      subtitle = row.email || row.phone || null;
      terms = [row.displayName, row.email, row.phone].filter((v): v is string => !!v);
      href = route(target.type === "PEOPLE" ? "contacts" : "companies", row.id);
    } else if (target.type === "LEADS") {
      const row = await this.leads.findById(ctx.tenantId, target.id, tx);
      if (!row) {
        throw new NotFoundError("Record not found");
      }
      const name = [row.firstName, row.lastName].filter(Boolean).join(" ");
      title = row.title || name || row.companyName || row.email || "";
      subtitle =
        [name, row.companyName, row.email, row.phone].find((value) => value && value !== title) ??
        null;
      terms = [title, name, row.companyName, row.email, row.phone].filter((v): v is string => !!v);
      href = route("leads", row.id);
    } else if (target.type === "DEALS") {
      const row = await this.deals.findById(ctx.tenantId, target.id, tx);
      if (!row) {
        throw new NotFoundError("Record not found");
      }
      const pipeline = await this.pipelines.getById(ctx.tenantId, row.pipelineId, tx);
      if (pipeline.isArchived) {
        throw new NotFoundError("Record not found");
      }
      title = row.title;
      terms = [title];
      href = route("deals", row.id);
    } else if (target.type === "NOTES") {
      const row = await this.notes.getNote(target.id, access, ctx, tx);
      title = row.subject;
      terms = [title];
      href = route("notes", row.id);
    } else if (target.type === "PIPELINES") {
      const row = await this.pipelines.getById(ctx.tenantId, target.id, tx);
      if (row.isArchived) {
        throw new NotFoundError("Record not found");
      }
      title = row.name;
      terms = [title];
      href = "/crm/deals?" + new URLSearchParams({ pipeline: row.id, view: "board" });
    } else if (target.type === "DEAL_VIEWS") {
      const row = (await this.views.list(ctx)).items.find(
        (row) => row.id === target.id && row.visibility === target.visibility
      );
      if (
        !row ||
        (await this.pipelines.getById(ctx.tenantId, row.state.pipelineId, tx)).isArchived
      ) {
        throw new NotFoundError("Record not found");
      }
      title = row.name;
      terms = [title];
      const p = new URLSearchParams({
        pipeline: row.state.pipelineId,
        view: "list",
        savedView: row.visibility + ":" + row.id,
        sort: row.state.sortBy,
        direction: row.state.sortDirection,
        columns: row.state.columns.join(","),
      });
      if (row.state.filters.q) {
        p.set("q", row.state.filters.q);
      }
      if (row.state.filters.status) {
        p.set("status", row.state.filters.status);
      }
      if (row.state.filters.stageId) {
        p.set("stage", row.state.filters.stageId);
      }
      if (row.state.filters.ownerUserId) {
        p.set("owner", row.state.filters.ownerUserId);
      }
      href = "/crm/deals?" + p;
    } else {
      title = "CRM";
      terms = [title];
      href = "/crm";
    }
    if (!verified) {
      await this.access.target(ctx, target, tx);
    }
    return {
      hit: {
        target,
        title: title.slice(0, 300),
        subtitle: subtitle?.slice(0, 300) ?? null,
        href,
        context: null,
      },
      terms,
    };
  }
}
