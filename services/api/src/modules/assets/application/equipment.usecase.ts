import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import {
  ASSETS_LIMITS,
  CreateEquipmentSchema,
  EquipmentVersionCommandSchema,
  ListEquipmentQuerySchema,
  MAX_EQUIPMENT_DOCUMENT_BYTES,
  UploadEquipmentDocumentSchema,
  LookupEquipmentQuerySchema,
  UpdateEquipmentSchema,
  legacyAssetIdentifierKey,
  normalizeAssetIdentifier,
  type Equipment,
  type EquipmentHistory,
  type EquipmentList,
  type EquipmentLookup,
  type EquipmentView,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  type AuditPort,
  type ClockPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { AssetsRuleViolation } from "../domain/assets-rule-violation";
import {
  archiveEquipment,
  addDocument,
  assertCanAddDocument,
  compareEquipment,
  identifierKeys,
  matchesEquipment,
  registerEquipment,
  removeDocument,
  restoreEquipment,
  updateEquipment,
  type EquipmentChange,
  type EquipmentChangeContext,
} from "../domain/equipment";
import {
  AssetsAccessService,
  EquipmentPermissionSets,
  type AssetsAuthorization,
} from "./assets-access.service";
import { AssetsCommandRunner, staleVersion } from "./assets-command-runner";
import {
  EQUIPMENT_DOCUMENTS,
  type EquipmentDocumentsPort,
  type EquipmentDocumentScope,
} from "../../documents/public";
import { matchesReceiptAttachment } from "../../../shared/inbound-email/receipt-attachment";
import {
  ASSETS_REPOSITORY,
  type AssetsIdentifierKind,
  type AssetsRepositoryPort,
  type AssetsResultReference,
  type AssetsScope,
} from "./ports/assets-repository.port";

const duplicate = {
  assetTag: () =>
    new AssetsRuleViolation(
      "DUPLICATE_ASSET_TAG",
      "Another equipment record in this workspace already uses this asset tag"
    ),
  serialNumber: () =>
    new AssetsRuleViolation(
      "DUPLICATE_SERIAL_NUMBER",
      "Another equipment record in this workspace already uses this serial number"
    ),
} as const;

/**
 * The equipment register: an operational identity per physical item. It records no quantities,
 * stock movements, purchase values or depreciation.
 */
@Injectable()
export class EquipmentUseCase {
  private readonly logger = new Logger(EquipmentUseCase.name);

  constructor(
    @Inject(ASSETS_REPOSITORY) private readonly repo: AssetsRepositoryPort,
    private readonly access: AssetsAccessService,
    private readonly runner: AssetsCommandRunner,
    @Inject(EQUIPMENT_DOCUMENTS) private readonly files: EquipmentDocumentsPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async list(query: unknown, ctx: UseCaseContext): Promise<EquipmentList> {
    const auth = await this.access.authorize(ctx, EquipmentPermissionSets.read);
    const {
      page = 1,
      pageSize = 25,
      archived = "active",
      ...rest
    } = ListEquipmentQuerySchema.parse(query);
    const filter = { ...rest, archived };
    const matches = (await this.repo.listEquipment(auth.scope))
      .filter((equipment) => matchesEquipment(equipment, filter))
      .sort(compareEquipment);
    return {
      items: matches.slice((page - 1) * pageSize, page * pageSize),
      page,
      pageSize,
      total: matches.length,
      access: auth.access,
    };
  }

  /** Exact match on a typed asset tag or serial number; archived records are found too. */
  async lookup(query: unknown, ctx: UseCaseContext): Promise<EquipmentLookup> {
    const auth = await this.access.authorize(ctx, EquipmentPermissionSets.read);
    const { identifier, kind } = LookupEquipmentQuerySchema.parse(query);
    const normalized = normalizeAssetIdentifier(identifier);
    const kinds: AssetsIdentifierKind[] = kind ? [kind] : ["assetTag", "serialNumber"];
    const [first, second] = await Promise.all(
      kinds.map(async (matchedOn) => ({
        matchedOn,
        match: await this.findIdentifierMatch(auth.scope, matchedOn, normalized),
      }))
    );
    if (first?.match && second?.match && first.match.id !== second.match.id) {
      throw new ConflictException({
        code: "Assets:AMBIGUOUS_IDENTIFIER",
        message: "The tag and serial number match different items. Choose the identifier type.",
      });
    }
    const result = first?.match ? first : second;
    return result?.match ? result : { match: null, matchedOn: null };
  }

  async detail(id: string, ctx: UseCaseContext): Promise<EquipmentView> {
    const auth = await this.access.authorize(ctx, EquipmentPermissionSets.read);
    return this.view(await this.require(auth.scope, id), auth);
  }

  async history(id: string, ctx: UseCaseContext): Promise<EquipmentHistory> {
    const auth = await this.access.authorize(ctx, EquipmentPermissionSets.read);
    await this.require(auth.scope, id);
    return { items: (await this.repo.listHistory(auth.scope, id)).reverse() };
  }

  create(body: unknown, key: string | undefined, ctx: UseCaseContext): Promise<EquipmentView> {
    const input = CreateEquipmentSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: EquipmentPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["equipment.create", input],
      replay: this.replay,
      run: async (auth, tx) => {
        if (
          (await this.repo.countEquipment(auth.scope, tx)) >= ASSETS_LIMITS.equipmentPerWorkspace
        ) {
          throw new AssetsRuleViolation(
            "EQUIPMENT_LIMIT_EXCEEDED",
            `A workspace register holds at most ${ASSETS_LIMITS.equipmentPerWorkspace} equipment records`
          );
        }
        const change = registerEquipment(input, this.context(auth));
        const keys = identifierKeys(change.equipment);
        await this.claim(auth.scope, "assetTag", keys.assetTag, change.equipment.id, tx);
        if (keys.serialNumber) {
          await this.claim(auth.scope, "serialNumber", keys.serialNumber, change.equipment.id, tx);
        }
        return this.commit(auth, "assets.equipment.created", change, tx);
      },
    });
  }

  update(
    id: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<EquipmentView> {
    const { version, ...fields } = UpdateEquipmentSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: EquipmentPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["equipment.update", id, version, fields],
      replay: this.replay,
      run: async (auth, tx) => {
        const current = await this.requireVersion(auth.scope, id, version, tx);
        const change = updateEquipment(current, fields, this.context(auth));
        if (!change) {
          return {
            result: await this.view(current, auth, tx),
            reference: { kind: "equipment", id },
          };
        }
        const before = identifierKeys(current);
        const after = identifierKeys(change.equipment);
        for (const kind of ["assetTag", "serialNumber"] as const) {
          if (current[kind] === change.equipment[kind]) {
            continue;
          }
          const next = after[kind];
          const priorKeys = new Set([before[kind], legacyAssetIdentifierKey(current[kind] ?? "")]);
          for (const previous of priorKeys) {
            if (
              previous &&
              previous !== next &&
              (await this.repo.findIdentifierOwner(auth.scope, kind, previous, tx)) === id
            ) {
              await this.repo.releaseIdentifier(auth.scope, kind, previous, tx);
            }
          }
          if (next) {
            await this.claim(auth.scope, kind, next, id, tx);
          }
        }
        return this.commit(auth, "assets.equipment.updated", change, tx);
      },
    });
  }

  /** Archival keeps the record, its identifiers and its history; nothing is deleted. */
  archive(id: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    return this.versionCommand("archive", id, body, key, ctx, (current, context) => ({
      action: "assets.equipment.archived",
      change: archiveEquipment(current, context),
    }));
  }

  restore(id: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    return this.versionCommand("restore", id, body, key, ctx, (current, context) => ({
      action: "assets.equipment.restored",
      change: restoreEquipment(current, context),
    }));
  }

  /**
   * Stores a warranty card, handover sheet or photo as a private file of this equipment record.
   * The declared media type must match the file signature.
   */
  async uploadDocument(
    id: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<EquipmentView> {
    const { version, base64, contentType, filename } = UploadEquipmentDocumentSchema.parse(body);
    const bytes = Buffer.from(base64, "base64");
    if (
      bytes.length > MAX_EQUIPMENT_DOCUMENT_BYTES ||
      bytes.toString("base64") !== base64 ||
      !matchesReceiptAttachment(contentType, bytes)
    ) {
      throw new BadRequestException({
        message: "The file is not a valid PDF, PNG or JPEG of at most 1 MB",
        code: "Assets:DOCUMENT_INVALID",
      });
    }
    const checksum = createHash("sha256").update(bytes).digest("hex");
    const uploadId = randomUUID();
    let stagedScope: EquipmentDocumentScope | undefined;
    try {
      return await this.runner.execute({
        ctx,
        permissions: EquipmentPermissionSets.manage,
        idempotencyKey: key,
        fingerprint: ["equipment.document.upload", id, version, filename, contentType, checksum],
        replay: this.replay,
        run: async (auth, tx) => {
          const current = await this.requireVersion(auth.scope, id, version, tx);
          assertCanAddDocument(current);
          const scope = { ...auth.scope, equipmentId: id };
          stagedScope = scope;
          const document = await this.files.upload(
            scope,
            uploadId,
            { filename, contentType, bytes },
            tx
          );
          return this.commit(
            auth,
            "assets.equipment.document-added",
            addDocument(current, document, this.context(auth)),
            tx
          );
        },
      });
    } catch (error) {
      if (stagedScope) {
        try {
          await this.files.discardUnregistered(stagedScope, uploadId);
        } catch {
          this.logger.warn(`Could not discard unregistered equipment document upload ${uploadId}`);
        }
      }
      throw error;
    }
  }

  /** Re-authorizes on every call; a removed document is no longer downloadable. */
  async downloadDocument(id: string, documentId: string, ctx: UseCaseContext) {
    const auth = await this.access.authorize(ctx, EquipmentPermissionSets.read);
    const equipment = await this.require(auth.scope, id);
    const file = equipment.documents.find((entry) => entry.documentId === documentId);
    const bytes = file
      ? await this.files.download({ ...auth.scope, equipmentId: id }, documentId)
      : null;
    if (!file || !bytes) {
      throw new NotFoundException("Document unavailable");
    }
    return { file, bytes };
  }

  removeDocument(
    id: string,
    documentId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<EquipmentView> {
    const input = EquipmentVersionCommandSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: EquipmentPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["equipment.document.remove", id, documentId, input],
      replay: this.replay,
      run: async (auth, tx) => {
        const current = await this.requireVersion(auth.scope, id, input.version, tx);
        const change = removeDocument(current, documentId, this.context(auth));
        await this.files.remove({ ...auth.scope, equipmentId: id }, documentId, tx);
        return this.commit(auth, "assets.equipment.document-removed", change, tx);
      },
    });
  }

  private versionCommand(
    name: string,
    id: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext,
    apply: (
      current: Equipment,
      context: EquipmentChangeContext
    ) => { action: string; change: EquipmentChange }
  ): Promise<EquipmentView> {
    const input = EquipmentVersionCommandSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: EquipmentPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: [`equipment.${name}`, id, input],
      replay: this.replay,
      run: async (auth, tx) => {
        const current = await this.requireVersion(auth.scope, id, input.version, tx);
        if (name === "archive" && (await this.repo.isHeld(auth.scope, id, tx))) {
          throw new AssetsRuleViolation(
            "EQUIPMENT_IN_CUSTODY",
            "Someone still holds this equipment. Record the return before archiving it."
          );
        }
        const { action, change } = apply(current, this.context(auth));
        return this.commit(auth, action, change, tx);
      },
    });
  }

  private context(auth: AssetsAuthorization): EquipmentChangeContext {
    return { now: this.clock.now().toISOString(), actorUserId: auth.userId, newId: randomUUID };
  }

  private async findIdentifierMatch(
    scope: AssetsScope,
    kind: AssetsIdentifierKind,
    normalized: string,
    tx?: TransactionContext
  ) {
    const id = await this.repo.findIdentifierOwner(scope, kind, normalized, tx);
    const record = id ? await this.repo.getEquipment(scope, id, tx) : null;
    if (record && normalizeAssetIdentifier(record[kind] ?? "") === normalized) {
      return record;
    }
    return (await this.findLegacyIdentifierMatch(scope, kind, normalized, tx)) ?? null;
  }

  private async findLegacyIdentifierMatch(
    scope: AssetsScope,
    kind: AssetsIdentifierKind,
    normalized: string,
    tx?: TransactionContext
  ) {
    // Older Unicode keys may predate composition after separator removal.
    if (!/\P{ASCII}/u.test(normalized)) {
      return undefined;
    }
    return (await this.repo.listEquipment(scope, tx)).find(
      (equipment) => normalizeAssetIdentifier(equipment[kind] ?? "") === normalized
    );
  }

  private async claim(
    scope: AssetsScope,
    kind: AssetsIdentifierKind,
    normalized: string,
    equipmentId: string,
    tx: TransactionContext
  ) {
    const owner = await this.repo.findIdentifierOwner(scope, kind, normalized, tx);
    const previous =
      owner ?? (await this.findLegacyIdentifierMatch(scope, kind, normalized, tx))?.id;
    if (previous && previous !== equipmentId) {
      throw duplicate[kind]();
    }
    if (!owner) {
      await this.repo.claimIdentifier(scope, kind, normalized, equipmentId, tx);
    }
  }

  /** Record, history entry and audit row in the caller's transaction. */
  private async commit(
    auth: AssetsAuthorization,
    action: string,
    { equipment, history }: EquipmentChange,
    tx: TransactionContext
  ): Promise<{ result: EquipmentView; reference: AssetsResultReference }> {
    await this.repo.saveEquipment(auth.scope, equipment, tx);
    await this.repo.appendHistory(auth.scope, history, tx);
    // Audit rows carry record references and changed field names only, never free-text values.
    await this.audit.log(
      {
        tenantId: auth.scope.tenantId,
        userId: auth.userId,
        action,
        entityType: "Equipment",
        entityId: equipment.id,
        metadata: {
          workspaceId: auth.scope.workspaceId,
          version: equipment.version,
          changedFields: history.changes.map((change) => change.field),
          ...(history.documentId ? { documentId: history.documentId } : {}),
        },
      },
      tx
    );
    return {
      result: await this.view(equipment, auth, tx),
      reference: { kind: "equipment", id: equipment.id },
    };
  }

  private async require(scope: AssetsScope, id: string, tx?: TransactionContext) {
    const equipment = await this.repo.getEquipment(scope, id, tx);
    if (!equipment) {
      // Also the answer for another workspace's or tenant's record id.
      throw new NotFoundException("Equipment not found");
    }
    return equipment;
  }

  private async requireVersion(
    scope: AssetsScope,
    id: string,
    version: number,
    tx: TransactionContext
  ) {
    const equipment = await this.require(scope, id, tx);
    if (equipment.version !== version) {
      throw staleVersion();
    }
    return equipment;
  }

  private readonly replay = async (
    auth: AssetsAuthorization,
    reference: AssetsResultReference,
    tx: TransactionContext
  ): Promise<EquipmentView> =>
    this.view(await this.require(auth.scope, reference.id, tx), auth, tx);

  private async view(
    equipment: Equipment,
    auth: AssetsAuthorization,
    tx?: TransactionContext
  ): Promise<EquipmentView> {
    return {
      ...equipment,
      held: await this.repo.isHeld(auth.scope, equipment.id, tx),
      access: auth.access,
    };
  }
}
