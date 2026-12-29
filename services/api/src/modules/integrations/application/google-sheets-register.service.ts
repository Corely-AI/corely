import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { EnvService } from "@corely/config";
import {
  SheetRecordSchema,
  SheetRegisterMappingSchema,
  SheetSettingsSchema,
  type RegisterSheetInputSchema,
  type SheetConfigureSchema,
  type SheetPreview,
  type SheetPublishSchema,
  type SheetSource,
} from "@corely/contracts";
import { AUDIT_PORT, OUTBOX_PORT, type AuditPort, type OutboxPort } from "@corely/kernel";
import type { z } from "zod";
import { stableDigest } from "../../../shared/utils/stable-digest";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { TenantEntitlementService } from "../../platform/public";
import {
  GoogleSheetsConnection,
  type SheetActor,
  type SheetWorkspace,
} from "../infrastructure/oauth/google-sheets-connection";
import {
  SheetRegisterStore,
  type SheetJob,
  type StoredSheetMapping,
} from "../infrastructure/prisma/sheet-register-store";
import { GoogleSheetsClient, SheetFailure } from "../infrastructure/providers/google-sheets-client";
import type { RegisterSourceReader } from "../public/register-source";
import {
  assertInsertAllowed,
  matchCandidates,
  rowSignature,
  sheetHeaders,
  sheetProjection,
  writtenValuesStillMatch,
} from "./sheet-register-plan";

export const SHEET_SOURCES = Symbol("sheet-register-sources");
export const REGISTER_REQUESTED = "integrations.sheets.register-requested";
const manage = "settings.integrations.manage";
const read = "settings.integrations.read";
const owner = {
  "vendor-bill": ["purchasing.read", "purchasing.write"],
  expense: ["expenses.read", "expenses.write"],
  "expense-claim": ["expenses.claims.bookkeeping"],
};

@Injectable()
export class GoogleSheetsRegisterService {
  constructor(
    private readonly env: EnvService,
    private readonly authorization: GetWorkspacePermissionsUseCase,
    private readonly entitlements: TenantEntitlementService,
    private readonly connection: GoogleSheetsConnection,
    private readonly provider: GoogleSheetsClient,
    private readonly store: SheetRegisterStore,
    @Inject(SHEET_SOURCES) private readonly sources: RegisterSourceReader[],
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort
  ) {}

  async settings(actor: SheetActor) {
    await this.authorize(actor);
    const [state, mapping] = await Promise.all([
      this.connection.state(actor),
      this.store.mapping(actor),
    ]);
    return SheetSettingsSchema.parse({
      ...state,
      mapping: mapping ? SheetRegisterMappingSchema.strip().parse(mapping) : null,
    });
  }

  async inspect(actor: SheetActor, id: string) {
    await this.authorize(actor, undefined, true);
    const { token } = await this.connection.grantFor(actor);
    return this.provider.inspect(token, id);
  }

  async headers(actor: SheetActor, input: z.infer<typeof RegisterSheetInputSchema>) {
    await this.authorize(actor, undefined, true);
    const { identity, token } = await this.connection.grantFor(actor);
    const grid = await this.provider.grid(token, input.workbookId, input.tabId);
    return {
      ...sheetHeaders(grid, input.headerRow),
      workbook: grid.workbook,
      tab: grid.tab,
      identity,
    };
  }

  async configure(actor: SheetActor, input: z.infer<typeof SheetConfigureSchema>) {
    const { identity, headers, headersVersion, workbook, tab } = await this.headers(actor, input);
    if (input.headersVersion !== headersVersion)
      throw new ConflictException("The selected headers changed.");
    const requested = Object.values(input.columns).filter((value) => value !== null);
    if (requested.some((col) => !headers.some(({ column }) => column === col))) {
      throw new BadRequestException("Each field must use a column from the selected header row.");
    }
    const names = requested.map((index) => headers.find(({ column }) => column === index)?.label);
    if (new Set(names).size !== names.length) {
      throw new BadRequestException("Mapped headers must have distinct names.");
    }
    await this.store.transaction(actor, async (tx) => {
      const current = await this.store.mapping(actor, tx);
      if ((current?.version ?? null) !== input.expectedVersion)
        throw new ConflictException("Reload the register mapping.");
      const record = {
        workbookId: input.workbookId,
        tabId: input.tabId,
        headerRow: input.headerRow,
        columns: input.columns,
        labels: input.labels,
        headersVersion,
        workbook,
        tab,
        headers,
        account: identity,
        version: randomUUID(),
      };
      await this.store.saveMapping(actor, record, tx);
      await this.audit.log(
        {
          tenantId: actor.tenantId,
          userId: actor.userId,
          action: "integration.google_sheets.mapping-saved",
          entityId: record.version,
          entityType: "GoogleSheetsRegister",
          metadata: { workspaceId: actor.workspaceId },
        },
        tx
      );
    });
    return this.settings(actor);
  }

  async history(actor: SheetActor, source: SheetSource) {
    await this.authorize(actor, source);
    return (await this.store.jobs(actor, source)).map((row) => SheetRecordSchema.parse(row));
  }

  async preview(actor: SheetActor, source: SheetSource) {
    return (await this.build(actor, source)).preview;
  }

  async publish(
    actor: SheetActor,
    source: SheetSource,
    command: z.infer<typeof SheetPublishSchema>
  ) {
    const plan = await this.build(actor, source);
    if (
      plan.current &&
      ["pending", "published", "matched"].includes(plan.current.outcome) &&
      plan.current.command.snapshot === command.snapshot &&
      stableDigest(plan.current.command) === stableDigest(command)
    ) {
      return SheetRecordSchema.parse(plan.current);
    }
    this.checkChoice(plan.preview, command);
    return this.store.transaction(actor, async (tx) => {
      const mapping = await this.store.mapping(actor, tx);
      if (mapping?.version !== plan.mapping.version)
        throw new ConflictException("The register mapping changed. Preview again.");
      const current = await this.store.job(actor, source, plan.marker, tx);
      if (current && ["pending", "published", "matched"].includes(current.outcome)) {
        if (stableDigest(current.command) !== stableDigest(command))
          throw new ConflictException("This record already has a register operation.");
        return SheetRecordSchema.parse(current);
      }
      const job: SheetJob = {
        id: plan.marker,
        revision: plan.preview.revision,
        target: plan.target,
        mappingVersion: mapping.version,
        actor: actor.userId,
        command,
        outcome: "pending",
        error: null,
        signature: null,
        url: null,
        updatedAt: new Date().toISOString(),
      };
      await this.store.saveJob(actor, source, job, tx);
      await this.outbox.enqueue(
        {
          tenantId: actor.tenantId,
          eventType: REGISTER_REQUESTED,
          payload: { workspaceId: actor.workspaceId, source, id: job.id },
          dispatch: "outbox-only",
        },
        tx
      );
      return SheetRecordSchema.parse(job);
    });
  }

  async deliver(scope: SheetWorkspace, source: SheetSource, id: string) {
    const job = await this.store.job(scope, source, id);
    if (!job || job.outcome !== "pending") return;
    const actor = { ...scope, userId: job.actor };
    try {
      const plan = await this.build(actor, source);
      if (plan.mapping.version !== job.mappingVersion || plan.marker !== id) {
        throw new SheetFailure("configuration");
      }
      let markers = plan.grid.markers.filter((entry) => entry.marker === id);
      if (!markers.length) {
        this.checkChoice(plan.preview, job.command);
        const row = job.command.candidate ? job.command.candidate.row - 1 : plan.mapping.headerRow;
        const insert = job.command.action === "match" ? null : plan.writes;
        if (insert)
          assertInsertAllowed(
            plan.grid,
            row,
            insert.map(({ column }) => column)
          );
        if (
          !(await this.connection.isConnected(scope, plan.mapping.account)) ||
          (await this.store.mapping(scope))?.version !== job.mappingVersion
        ) {
          throw new SheetFailure("configuration");
        }
        try {
          await this.provider.write(
            plan.token,
            {
              workbookId: plan.mapping.workbookId,
              tabId: plan.mapping.tabId,
            },
            {
              row,
              marker: id,
              metadataId: Number.parseInt(id.slice(0, 7), 16) + 1,
              insert,
              rowCount: plan.grid.rowCount,
            }
          );
        } catch (error) {
          // A lost response or a competing worker can still mean the entire batch was applied.
          if (
            !(error instanceof SheetFailure) ||
            !["provider-unavailable", "conflict"].includes(error.code)
          )
            throw error;
          const recovery = await this.provider.grid(
            plan.token,
            plan.mapping.workbookId,
            plan.mapping.tabId
          );
          if (!recovery.markers.some((entry) => entry.marker === id)) throw error;
        }
      }
      const checked = await this.provider.grid(
        plan.token,
        plan.mapping.workbookId,
        plan.mapping.tabId
      );
      this.checkHeaders(checked, plan.mapping);
      markers = checked.markers.filter((entry) => entry.marker === id);
      if (markers.length !== 1) throw new SheetFailure("conflict");
      const { row } = markers[0];
      const signature = rowSignature(checked, plan.mapping, row);
      const isMatch = job.command.action === "match";
      if (
        isMatch
          ? signature !== job.command.candidate?.signature
          : !writtenValuesStillMatch(checked, row, plan.writes)
      ) {
        throw new SheetFailure("conflict");
      }
      const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(plan.mapping.workbookId)}/edit#gid=${plan.mapping.tabId}`;
      await this.finish(scope, source, job, {
        outcome: isMatch ? "matched" : "published",
        signature,
        url,
        error: null,
      });
    } catch (error) {
      const reason =
        error instanceof SheetFailure
          ? error.code
          : error instanceof ConflictException
            ? "conflict"
            : error instanceof ForbiddenException || error instanceof NotFoundException
              ? "source-unavailable"
              : "provider-unavailable";
      await this.finish(scope, source, job, {
        outcome: reason === "conflict" ? "conflict" : "failed",
        error: reason,
        signature: null,
        url: null,
      });
    }
  }

  private finish(
    scope: SheetWorkspace,
    source: SheetSource,
    job: SheetJob,
    result: Pick<SheetJob, "outcome" | "error" | "signature" | "url">
  ) {
    return this.store.transaction(scope, async (tx) => {
      const latest = await this.store.job(scope, source, job.id, tx);
      if (!latest || latest.outcome !== "pending" || latest.updatedAt !== job.updatedAt) return;
      await this.store.saveJob(
        scope,
        source,
        { ...latest, ...result, updatedAt: new Date().toISOString() },
        tx
      );
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          userId: job.actor,
          action: `integration.google_sheets.${result.outcome}`,
          entityType: "GoogleSheetsRegister",
          entityId: job.id,
          metadata: { workspaceId: scope.workspaceId, source, error: result.error },
        },
        tx
      );
    });
  }

  private async build(actor: SheetActor, source: SheetSource) {
    await this.authorize(actor, source);
    const [mapping, facts, jobs] = await Promise.all([
      this.store.mapping(actor),
      this.sources.find((reader) => reader.kind === source.kind)?.read(actor, source.id),
      this.store.jobs(actor, source),
    ]);
    if (!mapping) throw new SheetFailure("configuration");
    if (!facts) throw new NotFoundException("No reviewed source is available.");
    const { token } = await this.connection.grantFor(actor, mapping.account);
    const grid = await this.provider.grid(token, mapping.workbookId, mapping.tabId);
    this.checkHeaders(grid, mapping);
    const revision = stableDigest(facts);
    const target = stableDigest([
      actor.tenantId,
      actor.workspaceId,
      mapping.workbookId,
      mapping.tabId,
    ]);
    const marker = stableDigest([target, source, revision]);
    const current = jobs.find((job) => job.id === marker);
    const prior = current?.signature
      ? current
      : jobs.find((job) => job.target === target && job.signature);
    const { values, writes } = sheetProjection(mapping, facts, this.env.WEB_BASE_URL);
    const candidates = matchCandidates(grid, mapping, facts);
    let state: SheetPreview["state"] = candidates.length ? "match" : "append";
    if (prior) {
      const existing = grid.markers.filter((entry) => entry.marker === prior.id);
      if (!existing.length) {
        state = "missing";
      } else if (
        existing.length !== 1 ||
        rowSignature(grid, mapping, existing[0].row) !== prior.signature ||
        (prior.id === marker && prior.outcome === "published" && candidates.length > 0)
      ) {
        state = "conflict";
      } else {
        state = prior.id === marker ? "published" : "corrected";
      }
    }
    const preview: SheetPreview = {
      source,
      register: grid.workbook,
      tab: grid.tab,
      revision,
      received: facts.received,
      state,
      values,
      candidates,
      record: current
        ? SheetRecordSchema.parse(current)
        : prior
          ? SheetRecordSchema.parse(prior)
          : null,
      snapshot: stableDigest({
        state,
        mapping: mapping.version,
        revision,
        candidates,
        prior: prior?.id ?? null,
      }),
    };
    return { preview, writes, grid, mapping, target, marker, token, current };
  }

  private checkHeaders(
    grid: Awaited<ReturnType<GoogleSheetsClient["grid"]>>,
    mapping: StoredSheetMapping
  ) {
    if (sheetHeaders(grid, mapping.headerRow).headersVersion !== mapping.headersVersion) {
      throw new SheetFailure("configuration");
    }
  }

  private checkChoice(preview: SheetPreview, command: z.infer<typeof SheetPublishSchema>) {
    if (preview.snapshot !== command.snapshot)
      throw new ConflictException("The register changed. Preview again.");
    if (
      command.action === "match" &&
      preview.state === "match" &&
      preview.candidates.some(
        ({ row, signature }) =>
          row === command.candidate?.row && signature === command.candidate.signature
      )
    )
      return;
    if (command.action === "append" && preview.state === "append" && !command.candidate) return;
    if (command.action === "correction" && preview.state === "corrected" && !command.candidate)
      return;
    throw new ConflictException("Confirm the available action in the updated preview.");
  }

  private async authorize(actor: SheetActor, source?: SheetSource, administrator = false) {
    const { permissions } = await this.authorization.execute(actor);
    const can = (key: string) =>
      !permissions.denied?.includes(key) &&
      (permissions.allowAll || permissions.allowed?.includes(key));
    if (administrator ? !can(manage) : !can(read) && !can(manage))
      throw new ForbiddenException("Sheets register access denied.");
    if (!source) return;
    const entitlement = await this.entitlements.getTenantEntitlement(actor.tenantId);
    if (
      !owner[source.kind].every(can) ||
      !entitlement.isAppEnabled(source.kind === "vendor-bill" ? "purchasing" : "expenses") ||
      (source.kind === "expense-claim" && !entitlement.isAppEnabled("people"))
    ) {
      throw new ForbiddenException("Reviewed source access denied.");
    }
  }
}
