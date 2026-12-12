import { CrmExportLimitError } from "../../domain/crm-export-error";
import { Inject, Injectable } from "@nestjs/common";
import {
  CRM_EXPORT_MAX_ROWS,
  CRM_EXPORT_MAX_BYTES,
  CrmExportQuerySchema,
  type CrmExportQuery,
} from "@corely/contracts";
import { ConflictError, NotFoundError, ValidationError, type UseCaseContext } from "@corely/kernel";
import { DEAL_REPO_PORT, type DealRepoPort } from "../ports/deal-repository.port";
import { LEAD_REPO_PORT, type LeadRepoPort } from "../ports/lead-repository.port";
import { CrmIdentityQueryService } from "./crm-identity-query.service";
import { DealViewsService } from "./deal-views.service";
import { serializeSafeCsv, safeCsvCell } from "../../../../shared/utils/safe-csv";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import {
  type CrmExportRow,
  personExportRow,
  companyExportRow,
  leadExportRow,
  dealExportRow,
} from "../../domain/crm-export-row";

type Page<T> = { items: T[]; nextCursor?: string | null };
async function collect<T>(
  read: (cursor?: string) => Promise<Page<T>>,
  project: (row: T) => CrmExportRow,
  fields: readonly string[]
): Promise<CrmExportRow[]> {
  const rows: CrmExportRow[] = [],
    ids = new Set<string>(),
    cursors = new Set<string>();
  let cursor: string | undefined;
  let byteCount = Buffer.byteLength(serializeSafeCsv([fields]), "utf8");
  for (let pageIndex = 0; pageIndex < 10; pageIndex++) {
    const page = await read(cursor);
    for (const item of page.items) {
      const row = project(item);
      if (ids.has(row.recordId)) {
        throw new ConflictError("Records changed during export; retry");
      }
      byteCount += 2 + Buffer.byteLength(row.cells.map(safeCsvCell).join(","), "utf8");
      if (byteCount > CRM_EXPORT_MAX_BYTES) {
        throw new CrmExportLimitError();
      }
      ids.add(row.recordId);
      rows.push(row);
      if (rows.length > CRM_EXPORT_MAX_ROWS) {
        throw new CrmExportLimitError();
      }
    }
    if (!page.nextCursor) {
      return rows;
    }
    if (cursors.has(page.nextCursor)) {
      throw new ConflictError("Records changed during export; retry");
    }
    cursors.add(page.nextCursor);
    cursor = page.nextCursor;
  }
  throw new CrmExportLimitError();
}

@Injectable()
export class CrmExportQueryService {
  constructor(
    @Inject(DEAL_REPO_PORT) private readonly deals: DealRepoPort,
    @Inject(LEAD_REPO_PORT) private readonly leads: LeadRepoPort,
    private readonly identities: CrmIdentityQueryService,
    private readonly views: DealViewsService
  ) {}
  async resolve(input: CrmExportQuery, ctx: UseCaseContext): Promise<CrmExportQuery> {
    const query = CrmExportQuerySchema.parse(input);
    if (query.object !== "DEALS" || query.source.mode !== "SAVED_VIEW") {
      return query;
    }
    const source = query.source;
    const { items } = await this.views.list(ctx);
    const view = items.find(
      (view) => view.id === source.id && view.visibility === source.visibility
    );
    if (!view) {
      throw new NotFoundError("Saved view not found");
    }
    if (view.version !== source.expectedVersion) {
      throw new ConflictError("Saved view changed; create another export");
    }
    return { ...query, source: { mode: "CURRENT", state: view.state } };
  }
  async snapshot(query: CrmExportQuery, ctx: UseCaseContext) {
    let rows: CrmExportRow[];
    if (query.object === "PEOPLE") {
      rows = await collect(
        async (cursor) => {
          const page = await this.identities.list(ctx.tenantId, {
            kind: "INDIVIDUAL",
            ...query.filter,
            cursor,
            pageSize: 100,
          });
          return { items: page.items, nextCursor: page.nextCursor };
        },
        (row) => personExportRow(row, query.fields),
        query.fields
      );
    } else if (query.object === "COMPANIES") {
      rows = await collect(
        async (cursor) => {
          const page = await this.identities.list(ctx.tenantId, {
            kind: "ORGANIZATION",
            ...query.filter,
            cursor,
            pageSize: 100,
          });
          return { items: page.items, nextCursor: page.nextCursor };
        },
        (row) => companyExportRow(row, query.fields),
        query.fields
      );
    } else if (query.object === "LEADS") {
      rows = await collect(
        (cursor) => this.leads.listPage(ctx.tenantId, query.filter, 100, cursor),
        (row) => leadExportRow(row, query.fields),
        query.fields
      );
    } else {
      if (query.source.mode !== "CURRENT") {
        throw new ValidationError("Resolve the saved view before exporting");
      }
      const state = query.source.state;
      rows = await collect(
        (cursor) =>
          this.deals.list(
            ctx.tenantId,
            {
              pipelineId: state.pipelineId,
              ...state.filters,
              sortBy: state.sortBy,
              sortDirection: state.sortDirection,
            },
            100,
            cursor
          ),
        (row) => dealExportRow(row, query.fields),
        query.fields
      );
    }
    return { rows, fingerprint: stableDigest({ query, rows }) };
  }
}
