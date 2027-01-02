import { createHash } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  CreateProcedureSchema,
  ProcedureFileMaxBytes,
  ProcedureTransitionSchema,
  PublishedProcedureSearchSchema,
  UpdateProcedureSchema,
  type ProcedureDetail,
  type ProcedureList,
  type PublishedProcedure,
  type PublishedProcedureReaderDetail,
  type PublishedProcedureSearchResult,
  type PublishedProcedureSummary,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  type AuditPort,
  type OutboxPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { PROCEDURE_DOCUMENTS, type ProcedureDocuments } from "../../documents/public";
import {
  GetEffectivePermissionsUseCase,
  USER_REPOSITORY_TOKEN,
  type UserRepositoryPort,
} from "../../identity/public";
import { TenantEntitlementService } from "../../platform/public";
import { publishProcedure, type ProcedureRecord } from "../domain/procedure";
import { containsRestrictedSupportArticleText } from "../domain/support-article-privacy";
import { findProcedurePassages } from "../domain/procedure-passages";
import {
  PROCEDURE_REPOSITORY,
  type ProcedureRepository,
  type ProcedureScope,
} from "./ports/procedure-repository.port";
import type { PublishedProcedureReader } from "./ports/published-procedure-reader.port";
import type {
  SupportDraftPolicy,
  SupportPublicationPolicy,
  SupportKnowledgeWorkflow,
} from "./ports/support-knowledge-workflow.port";

type Command = "create" | "edit" | "publish" | "archive";
type Input = ReturnType<typeof UpdateProcedureSchema.parse>;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const READER_LIST_LIMIT = 100;

function readPublication(record: ProcedureRecord): PublishedProcedure {
  if (record.archivedAt || !record.published) {
    throw new NotFoundException("Procedure not found");
  }
  return record.published;
}

function readerSummary(
  record: ProcedureRecord,
  published: PublishedProcedure,
  today: string
): PublishedProcedureSummary {
  return {
    id: record.id,
    ownerName: record.ownerName,
    title: published.title,
    reviewDate: published.reviewDate,
    version: published.version,
    reviewOverdue: published.reviewDate < today,
  };
}

function searchText(value: string) {
  return value.normalize("NFKC").toLowerCase();
}

function commandId(values: unknown) {
  // An upload retried after a transaction failure writes to the same storage key.
  const hex = hash(values);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

@Injectable()
export class ProceduresUseCase implements PublishedProcedureReader, SupportKnowledgeWorkflow {
  private supportDraftPolicy?: SupportDraftPolicy;

  constructor(
    @Inject(PROCEDURE_REPOSITORY) private readonly repo: ProcedureRepository,
    @Inject(PROCEDURE_DOCUMENTS) private readonly files: ProcedureDocuments,
    @Inject(GetEffectivePermissionsUseCase)
    private readonly permissions: Pick<GetEffectivePermissionsUseCase, "execute">,
    @Inject(TenantEntitlementService)
    private readonly entitlements: Pick<TenantEntitlementService, "isAppEnabled">,
    @Inject(USER_REPOSITORY_TOKEN) private readonly users: Pick<UserRepositoryPort, "findById">,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort
  ) {}

  registerDraftPolicy(policy: SupportDraftPolicy) {
    this.supportDraftPolicy = policy;
  }

  private canManageSupportDraft(ctx: UseCaseContext, tx?: TransactionContext) {
    return this.supportDraftPolicy?.canManage(ctx, tx) ?? Promise.resolve(false);
  }

  /** Knowledge read access for the trusted request context; refuses everyone else. */
  async authorize(ctx: UseCaseContext, tx?: TransactionContext) {
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Workspace membership required");
    }
    const { permissions } = await this.permissions.execute(ctx, tx);
    const can = (key: string) =>
      !permissions.denied.includes(key) &&
      (permissions.allowAll || permissions.allowed.includes(key));
    if (
      !can("knowledge.read") ||
      !(await this.entitlements.isAppEnabled(tenantId, "knowledge", tx))
    ) {
      throw new ForbiddenException("Knowledge access denied");
    }
    return { scope: { tenantId, workspaceId }, userId, canManage: can("knowledge.manage") };
  }

  private async record(scope: ProcedureScope, id: string, tx?: TransactionContext) {
    const record = await this.repo.get(scope, id, tx);
    if (!record) {
      throw new NotFoundException("Procedure not found");
    }
    return record;
  }

  private view(
    record: ProcedureRecord,
    canManage: boolean,
    supportLinked = false
  ): ProcedureDetail {
    if (canManage) {
      return {
        ...record,
        canManage,
        ...(supportLinked ? { requiresSupportApproval: true as const } : {}),
      };
    }
    if (record.archivedAt || !record.published) {
      throw new NotFoundException("Procedure not found");
    }
    return { ...record, draft: null, revision: record.published.version, canManage };
  }

  async list(ctx: UseCaseContext): Promise<ProcedureList> {
    const { scope, canManage } = await this.authorize(ctx);
    const records = await this.repo.list(scope);
    const hiddenDraftIds =
      canManage && !(await this.canManageSupportDraft(ctx))
        ? await this.repo.supportSourceIds(scope)
        : new Set<string>();
    const items = records
      .flatMap((r): ProcedureList["items"] => {
        const canManageRecord = canManage && !(r.draft && hiddenDraftIds.has(r.id));
        if (!canManageRecord && r.archivedAt) {
          return [];
        }
        const fields = canManageRecord ? (r.draft ?? r.published) : r.published;
        if (!fields) {
          return [];
        }
        return [
          {
            id: r.id,
            ownerName: r.ownerName,
            title: fields.title,
            reviewDate: fields.reviewDate,
            publishedVersion: r.published?.version ?? null,
            status: r.archivedAt ? "archived" : r.published ? "published" : "draft",
            hasDraft: canManageRecord && r.draft !== null,
          },
        ];
      })
      .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
    return { canManage, items };
  }

  async detail(id: string, ctx: UseCaseContext) {
    const { scope, canManage } = await this.authorize(ctx);
    const record = await this.record(scope, id);
    const supportLinked = canManage && Boolean(await this.repo.supportSource(scope, id));
    const canManageRecord =
      canManage && (!supportLinked || !record.draft || (await this.canManageSupportDraft(ctx)));
    return this.view(record, canManageRecord, supportLinked);
  }

  async searchPublished(
    query: unknown,
    ctx: UseCaseContext
  ): Promise<PublishedProcedureSearchResult> {
    const { scope, canManage } = await this.authorize(ctx);
    const { query: text } = PublishedProcedureSearchSchema.parse(query);
    const search = searchText(text);
    const today = new Date().toISOString().slice(0, 10);
    const items = (await this.repo.list(scope)).flatMap((record) => {
      const { published } = record;
      if (record.archivedAt || !published) {
        return [];
      }
      const { content, title } = published;
      const matches =
        !search ||
        searchText(title).includes(search) ||
        (content.kind === "page" && searchText(content.text).includes(search)) ||
        (content.kind === "file" && searchText(content.filename).includes(search));
      return matches ? [readerSummary(record, published, today)] : [];
    });
    items.sort(
      (left, right) => left.title.localeCompare(right.title) || left.id.localeCompare(right.id)
    );
    return {
      items: items.slice(0, READER_LIST_LIMIT),
      limited: items.length > READER_LIST_LIMIT,
      canManage,
    };
  }

  async canRead(id: string, ctx: UseCaseContext, tx?: TransactionContext): Promise<boolean> {
    try {
      const { scope } = await this.authorize(ctx, tx);
      readPublication(await this.record(scope, id, tx));
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException || error instanceof NotFoundException) {
        return false;
      }
      throw error;
    }
  }

  async previewPublished(id: string, ctx: UseCaseContext): Promise<PublishedProcedureSummary> {
    const { scope } = await this.authorize(ctx);
    const record = await this.record(scope, id);
    return readerSummary(record, readPublication(record), new Date().toISOString().slice(0, 10));
  }

  async detailPublished(
    id: string,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<PublishedProcedureReaderDetail> {
    const { scope } = await this.authorize(ctx, tx);
    const record = await this.record(scope, id, tx);
    const published = readPublication(record);
    return {
      id: record.id,
      ownerName: record.ownerName,
      published,
      reviewOverdue: published.reviewDate < new Date().toISOString().slice(0, 10),
    };
  }

  async findPublishedPassages(question: string, ctx: UseCaseContext) {
    const { scope } = await this.authorize(ctx);
    return findProcedurePassages(
      question,
      await this.repo.list(scope),
      new Date().toISOString().slice(0, 10)
    );
  }

  async download(id: string, fileId: string, ctx: UseCaseContext, publishedOnly = false) {
    const { scope, canManage } = await this.authorize(ctx);
    const stored = await this.record(scope, id);
    const canReadDraft =
      canManage &&
      !publishedOnly &&
      (!stored.draft ||
        !(await this.repo.supportSource(scope, id)) ||
        (await this.canManageSupportDraft(ctx)));
    const record = this.view(stored, canReadDraft);
    const file = [record.draft?.content, record.published?.content].find(
      (content) => content?.kind === "file" && content.fileId === fileId
    );
    if (file?.kind !== "file") {
      throw new NotFoundException("Procedure file not found");
    }
    const bytes = await this.files.read({ ...scope, procedureId: id }, fileId);
    if (!bytes) {
      throw new NotFoundException("Procedure file not found");
    }
    return { bytes, filename: file.filename };
  }

  private async content(
    scope: ProcedureScope,
    procedureId: string,
    fileId: string,
    content: Input["content"],
    previous: ProcedureRecord | null,
    tx: TransactionContext
  ) {
    if (content.kind !== "file") {
      return content;
    }
    if (!content.upload) {
      const retained = (previous?.draft ?? previous?.published)?.content;
      if (retained?.kind !== "file") {
        throw new BadRequestException("Select a file");
      }
      return retained;
    }
    const bytes = Buffer.from(content.upload.base64, "base64");
    if (
      !bytes.length ||
      bytes.length > ProcedureFileMaxBytes ||
      bytes.toString("base64") !== content.upload.base64
    ) {
      throw new BadRequestException("Invalid procedure file");
    }
    const filename = content.upload.filename;
    await this.files.store({ ...scope, procedureId }, fileId, { filename, bytes }, tx);
    return { kind: "file" as const, fileId, filename };
  }

  async command(
    kind: Command,
    id: string | undefined,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext,
    supportPolicy?: SupportPublicationPolicy
  ) {
    const initial = await this.authorize(ctx);
    if (!initial.canManage) {
      throw new ForbiddenException("Knowledge management required");
    }
    if (!key || key.length > 160 || !/^[\w-]+$/.test(key)) {
      throw new BadRequestException("A valid Idempotency-Key is required");
    }
    const input =
      kind === "create"
        ? CreateProcedureSchema.parse(body)
        : kind === "edit"
          ? UpdateProcedureSchema.parse(body)
          : ProcedureTransitionSchema.parse(body);
    const commandKey = hash([initial.userId, key]);
    const fingerprint = hash([kind, id, input]);

    return this.repo.transaction(initial.scope, async (tx) => {
      const { scope, userId, canManage } = await this.authorize(ctx, tx);
      if (!canManage) {
        throw new ForbiddenException("Knowledge management required");
      }
      const previous = id ? await this.record(scope, id, tx) : null;
      const supportSource = id ? await this.repo.supportSource(scope, id, tx) : null;
      if (
        supportSource &&
        (kind === "edit" || (previous?.draft && !supportPolicy)) &&
        !(await this.canManageSupportDraft(ctx, tx))
      ) {
        throw new ForbiddenException("A designated support reviewer must manage this draft");
      }
      if (kind === "publish" && supportSource) {
        if (!supportPolicy) {
          throw new ConflictException("Review the current support source before publishing");
        }
      } else if (supportPolicy) {
        throw new NotFoundException("Support article not found");
      }
      const replay = await this.repo.getReplay(scope, commandKey, tx);
      if (replay) {
        if (replay.fingerprint !== fingerprint) {
          throw new ConflictException("Idempotency key already used");
        }
        await supportPolicy?.authorizeReplay(tx);
        return this.view(
          await this.record(scope, replay.procedureId, tx),
          true,
          Boolean(supportSource)
        );
      }

      if (supportSource && supportPolicy) {
        await supportPolicy.validate(supportSource, previous?.draft ?? null, tx);
      }

      if (
        previous &&
        (previous.archivedAt || !("revision" in input) || previous.revision !== input.revision)
      ) {
        throw new ConflictException("Procedure changed or has been archived");
      }
      const procedureId = id ?? commandId([scope, commandKey]);
      const now = new Date();
      const record: ProcedureRecord = previous
        ? { ...previous, revision: previous.revision + 1 }
        : await this.newRecord(procedureId, userId, tx);

      if ("content" in input) {
        if (
          supportSource &&
          (input.content.kind !== "page" ||
            containsRestrictedSupportArticleText(`${input.title}\n${input.content.text}`))
        ) {
          throw new BadRequestException(
            "Use a plain-text article without private details or links"
          );
        }
        const fileId = commandId([procedureId, commandKey, fingerprint]);
        record.draft = {
          title: input.title,
          reviewDate: input.reviewDate,
          content: await this.content(scope, procedureId, fileId, input.content, previous, tx),
        };
        if (supportSource) {
          await this.supportDraftPolicy?.validateEdit(supportSource, record.draft, ctx, tx);
        }
      } else if (kind === "publish") {
        if (!record.draft) {
          throw new ConflictException("Save a draft before publishing");
        }
        if (
          supportSource &&
          (record.draft.content.kind !== "page" ||
            containsRestrictedSupportArticleText(
              `${record.draft.title}\n${record.draft.content.text}`
            ))
        ) {
          throw new BadRequestException(
            "Remove private details and links before sharing this article"
          );
        }
        record.published = publishProcedure(record.draft, record.published, now);
        record.draft = null;
        await this.repo.saveVersion(scope, procedureId, record.published, tx);
      } else {
        record.archivedAt = now.toISOString();
      }

      await this.repo.saveReplay(scope, commandKey, { fingerprint, procedureId }, tx);
      await this.saveCommand(kind, scope, userId, record, ctx.correlationId, tx);
      return this.view(record, true, Boolean(supportSource));
    });
  }

  async createSupportDraft(
    ctx: UseCaseContext,
    prepare: Parameters<SupportKnowledgeWorkflow["createSupportDraft"]>[1]
  ) {
    const initial = await this.authorize(ctx);
    if (!initial.canManage) {
      throw new ForbiddenException("Knowledge management required");
    }
    return this.repo.transaction(initial.scope, async (tx) => {
      const { scope, userId, canManage } = await this.authorize(ctx, tx);
      if (!canManage) {
        throw new ForbiddenException("Knowledge management required");
      }
      const { source, draft } = await prepare(tx);
      const id = commandId([
        scope,
        "approved-support-reply",
        source.ticketId,
        source.reviewRevision,
        source.replyId,
      ]);
      const existing = await this.repo.get(scope, id, tx);
      if (existing?.archivedAt) {
        throw new ConflictException("This support article has been archived");
      }
      if (existing) {
        return this.view(existing, true, true);
      }
      const record = await this.newRecord(id, userId, tx);
      record.draft = draft;
      await this.repo.saveSupportSource(scope, id, source, tx);
      await this.saveCommand("create", scope, userId, record, ctx.correlationId, tx);
      return this.view(record, true, true);
    });
  }

  publishSupportDraft(
    id: string,
    revision: number,
    key: string | undefined,
    ctx: UseCaseContext,
    policy: SupportPublicationPolicy
  ) {
    return this.command("publish", id, { revision }, key, ctx, policy);
  }

  private async newRecord(
    id: string,
    userId: string,
    tx: TransactionContext
  ): Promise<ProcedureRecord> {
    return {
      id,
      ownerUserId: userId,
      ownerName: (await this.users.findById(userId, tx))?.getName() ?? null,
      revision: 1,
      draft: null,
      published: null,
      archivedAt: null,
    };
  }

  private async saveCommand(
    kind: Command,
    scope: ProcedureScope,
    userId: string,
    record: ProcedureRecord,
    correlationId: string | undefined,
    tx: TransactionContext
  ) {
    await this.repo.save(scope, record, tx);
    await this.audit.log(
      {
        tenantId: scope.tenantId,
        userId,
        action: `knowledge.procedure.${kind}`,
        entityType: "Procedure",
        entityId: record.id,
        metadata: {
          workspaceId: scope.workspaceId,
          revision: record.revision,
          version: record.published?.version ?? null,
        },
      },
      tx
    );
    if (kind === "publish" || kind === "archive") {
      await this.outbox.enqueue(
        {
          tenantId: scope.tenantId,
          eventType: `knowledge.procedure.${kind}`,
          correlationId,
          payload: {
            workspaceId: scope.workspaceId,
            procedureId: record.id,
            version: record.published?.version ?? null,
          },
        },
        tx
      );
    }
  }
}
