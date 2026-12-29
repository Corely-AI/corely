import { Inject, Injectable } from "@nestjs/common";
import {
  AddCrmSuppressionSchema,
  AddSegmentPersonSchema,
  SegmentAssignmentCursorSchema,
  segmentAssignmentTag,
  CreateCrmSegmentSchema,
  ListCrmSuppressionsSchema,
  RemoveCrmSuppressionSchema,
  SetCrmEmailPermissionSchema,
  type CrmEmailPermission,
  type CrmSegment,
  type CrmSegmentDetail,
  type CrmSuppression,
  type CrmSuppressionReason,
  type ListCrmIdentities,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  type AuditPort,
  type OutboxPort,
  type TransactionContext,
  type TransactionalIdempotencyPort,
  type UseCaseContext,
} from "@corely/kernel";
import {
  PERSON_TAG_PORT,
  type PersonTagPort,
  PARTY_QUERY_PORT,
  type PartyQueryPort,
} from "../../../party/public";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import {
  CRM_EMAIL_PERMISSION_REPOSITORY,
  CRM_SEGMENT_REPOSITORY,
  CRM_SUPPRESSION_REPOSITORY,
  type CrmEmailPermissionRepositoryPort,
  type CrmSegmentRepositoryPort,
  type CrmSuppressionRepositoryPort,
  type CrmWorkspaceScope,
  type StoredCrmEmailPermission,
  type StoredCrmSegment,
  type StoredCrmSuppression,
} from "../ports/crm-audience.port";
import { CrmJobAccessService } from "./crm-job-access.service";
import { CrmNoReplyReminderService } from "./crm-no-reply-reminder.service";
import { CrmContactFilterService } from "./crm-contact-filter.service";

const READ_CONTACTS = ["crm.deals.read", "party.customers.read"] as const;
const MANAGE_SEGMENTS = ["crm.deals.read", "crm.deals.manage", "party.customers.read"] as const;
const MANAGE_AUDIENCE = ["crm.audience.manage", "party.customers.read"] as const;

const permissionView = (
  partyId: string,
  stored: StoredCrmEmailPermission | null
): CrmEmailPermission => ({
  partyId,
  basis: stored?.basis ?? "NONE",
  source: stored?.source ?? null,
  grantedAt: stored?.grantedAt?.toISOString() ?? null,
  reason: stored?.reason ?? null,
  recordedAt: stored?.updatedAt.toISOString() ?? null,
  recordedByUserId: stored?.recordedByUserId ?? null,
});

const suppressionView = (row: StoredCrmSuppression): CrmSuppression => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
});

/**
 * Contact filters, saved segments, email permission and the workspace suppression list.
 * These decide who CRM mail may reach; the crm-mail module enforces them on every send.
 */
@Injectable()
export class CrmAudienceService {
  constructor(
    private readonly access: CrmJobAccessService,
    private readonly filters: CrmContactFilterService,
    @Inject(PERSON_TAG_PORT) private readonly personTags: PersonTagPort,
    @Inject(PARTY_QUERY_PORT) private readonly parties: PartyQueryPort,
    @Inject(CRM_EMAIL_PERMISSION_REPOSITORY)
    private readonly permissions: CrmEmailPermissionRepositoryPort,
    @Inject(CRM_SUPPRESSION_REPOSITORY) private readonly suppressions: CrmSuppressionRepositoryPort,
    @Inject(CRM_SEGMENT_REPOSITORY) private readonly segments: CrmSegmentRepositoryPort,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT) private readonly commands: TransactionalIdempotencyPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    private readonly reminders: CrmNoReplyReminderService
  ) {}

  private async record(
    scope: CrmWorkspaceScope,
    userId: string | null,
    action: string,
    entity: { type: string; id: string },
    metadata: Record<string, unknown>,
    tx: TransactionContext
  ) {
    await this.audit.log(
      {
        tenantId: scope.tenantId,
        userId: userId ?? "system",
        action,
        entityType: entity.type,
        entityId: entity.id,
        metadata: { workspaceId: scope.workspaceId, ...metadata },
      },
      tx
    );
    await this.outbox.enqueue(
      {
        tenantId: scope.tenantId,
        eventType: action,
        payload: { workspaceId: scope.workspaceId, userId, entityId: entity.id },
      },
      tx
    );
  }

  // Contact list

  /** Route guards already require contact read access here, as for the unfiltered list. */
  listContacts(tenantId: string, input: ListCrmIdentities) {
    return this.filters.list(tenantId, input);
  }

  // Email permission

  private async contact(tenantId: string, partyId: string, tx?: TransactionContext) {
    const identity = await this.parties.getSalesIdentity(tenantId, partyId, tx);
    if (!identity) {
      throw new NotFoundError("Contact not found");
    }
    return identity;
  }

  async getPermission(ctx: UseCaseContext, partyId: string) {
    const actor = await this.access.assert(ctx, READ_CONTACTS);
    await this.contact(actor.tenantId, partyId);
    return permissionView(partyId, await this.permissions.get(actor.tenantId, partyId));
  }

  async assertDraftEmailPermission(
    tenantId: string,
    emails: string[],
    linkedPartyId?: string,
    tx?: TransactionContext
  ) {
    const linked = linkedPartyId
      ? await this.parties.getSalesIdentity(tenantId, linkedPartyId, tx)
      : null;
    for (const email of new Set(emails.map((address) => address.toLowerCase()))) {
      const useLinked = linked?.email?.toLowerCase() === email;
      const ids = useLinked
        ? [linked.id]
        : await this.parties.findPeopleByEmail(tenantId, email, tx);
      const contact = useLinked
        ? linked
        : ids.length === 1
          ? await this.parties.getSalesIdentity(tenantId, ids[0], tx)
          : null;
      if (!contact || contact.kind !== "INDIVIDUAL" || contact.archivedAt) {
        throw new ForbiddenError("Each draft recipient must match an active CRM contact");
      }
      const permission = await this.permissions.get(tenantId, contact.id, tx);
      if (!permission || permission.basis === "NONE") {
        throw new ForbiddenError("Email permission is off or missing for a draft recipient");
      }
    }
  }

  async setPermission(ctx: UseCaseContext, partyId: string, raw: unknown) {
    const input = SetCrmEmailPermissionSchema.parse(raw);
    const actor = await this.access.assert(ctx, MANAGE_AUDIENCE);
    const { idempotencyKey, ...change } = input;
    return this.commands.runTransactional(
      JSON.stringify([
        "crm.email-permission",
        actor.tenantId,
        actor.userId,
        partyId,
        idempotencyKey,
      ]),
      async (tx) => {
        await this.access.assert(ctx, MANAGE_AUDIENCE, tx);
        await this.contact(actor.tenantId, partyId, tx);
        const before = await this.permissions.get(actor.tenantId, partyId, tx);
        const after = await this.permissions.upsert(
          actor.tenantId,
          {
            partyId,
            basis: change.basis,
            source: change.source,
            grantedAt: change.basis === "NONE" ? null : new Date(change.grantedAt ?? Date.now()),
            reason: change.reason,
            recordedByUserId: actor.userId,
          },
          tx
        );
        await this.record(
          actor,
          actor.userId,
          "crm.email_permission.changed",
          { type: "party", id: partyId },
          {
            before: before ? { basis: before.basis, source: before.source } : null,
            after: { basis: after.basis, source: after.source },
            grantedAt: after.grantedAt?.toISOString() ?? null,
            reason: change.reason,
          },
          tx
        );
        if (after.basis === "NONE") {
          await this.reminders.cancel(actor.tenantId, { reason: "OPT_OUT", partyId }, tx);
        }
        return permissionView(partyId, after);
      },
      stableDigest(change)
    );
  }

  // Suppressions

  async listSuppressions(ctx: UseCaseContext, raw: unknown) {
    const input = ListCrmSuppressionsSchema.parse(raw);
    const actor = await this.access.assert(ctx, ["crm.audience.manage"]);
    const page = await this.suppressions.list(actor, { ...input, pageSize: input.pageSize ?? 50 });
    return { items: page.items.map(suppressionView), nextCursor: page.nextCursor };
  }

  async addSuppression(ctx: UseCaseContext, raw: unknown) {
    const input = AddCrmSuppressionSchema.parse(raw);
    const actor = await this.access.assert(ctx, ["crm.audience.manage"]);
    return this.commands.runTransactional(
      JSON.stringify([
        "crm.suppression.add",
        actor.tenantId,
        actor.workspaceId,
        input.idempotencyKey,
      ]),
      async (tx) => {
        await this.access.assert(ctx, ["crm.audience.manage"], tx);
        const result = await this.suppressions.add(
          actor,
          {
            email: input.email,
            reason: "MANUAL",
            source: "manual",
            note: input.note ?? null,
            createdByUserId: actor.userId,
          },
          tx
        );
        if (result.created) {
          await this.record(
            actor,
            actor.userId,
            "crm.suppression.added",
            { type: "crm.suppression", id: result.suppression.id },
            { reason: "MANUAL" },
            tx
          );
        }
        await this.reminders.cancel(
          actor.tenantId,
          {
            reason: "OPT_OUT",
            workspaceId: actor.workspaceId,
            recipient: result.suppression.email,
          },
          tx
        );
        return suppressionView(result.suppression);
      },
      stableDigest({ email: input.email.toLowerCase(), note: input.note ?? null })
    );
  }

  async removeSuppression(ctx: UseCaseContext, id: string, raw: unknown) {
    const input = RemoveCrmSuppressionSchema.parse(raw);
    const actor = await this.access.assert(ctx, ["crm.audience.manage"]);
    return this.commands.runTransactional(
      JSON.stringify([
        "crm.suppression.remove",
        actor.tenantId,
        actor.workspaceId,
        id,
        input.idempotencyKey,
      ]),
      async (tx) => {
        await this.access.assert(ctx, ["crm.audience.manage"], tx);
        const existing = await this.suppressions.findById(actor, id, tx);
        if (!existing) {
          throw new NotFoundError("Suppression not found");
        }
        await this.suppressions.remove(actor, id, tx);
        await this.record(
          actor,
          actor.userId,
          "crm.suppression.removed",
          { type: "crm.suppression", id },
          { previousReason: existing.reason, reason: input.reason },
          tx
        );
        return { removed: true };
      },
      stableDigest({ id, reason: input.reason })
    );
  }

  /** Records an opt-out, bounce or complaint without a user (public link or provider event). */
  async suppressFromEvent(
    scope: CrmWorkspaceScope,
    email: string,
    reason: Exclude<CrmSuppressionReason, "MANUAL">,
    source: string,
    tx: TransactionContext
  ) {
    const result = await this.suppressions.add(
      scope,
      { email, reason, source, note: null, createdByUserId: null },
      tx
    );
    if (result.created) {
      await this.record(
        scope,
        null,
        "crm.suppression.added",
        { type: "crm.suppression", id: result.suppression.id },
        { reason, source },
        tx
      );
    }
    await this.reminders.cancel(
      scope.tenantId,
      {
        reason: "OPT_OUT",
        workspaceId: scope.workspaceId,
        recipient: result.suppression.email,
      },
      tx
    );
    return result.suppression;
  }

  /** Refuses a send that includes a suppressed address. Used by every CRM mail send. */
  async assertSendable(scope: CrmWorkspaceScope, emails: string[], tx?: TransactionContext) {
    const suppressed = await this.suppressions.suppressedAmong(scope, emails, tx);
    if (suppressed.size) {
      throw new ForbiddenError(
        "A recipient unsubscribed or cannot receive CRM mail from this workspace"
      );
    }
  }

  suppressedAmong(scope: CrmWorkspaceScope, emails: string[], tx?: TransactionContext) {
    return this.suppressions.suppressedAmong(scope, emails, tx);
  }

  // Segments

  private async segmentView(
    actor: CrmWorkspaceScope,
    segment: StoredCrmSegment
  ): Promise<CrmSegment> {
    return {
      id: segment.id,
      name: segment.name,
      description: segment.description,
      filter: segment.filter,
      count: await this.filters.count(actor.tenantId, segment.filter),
      createdAt: segment.createdAt.toISOString(),
      updatedAt: segment.updatedAt.toISOString(),
    };
  }

  async assignmentOptions(ctx: UseCaseContext, cursor: unknown) {
    const actor = await this.access.assert(ctx, READ_CONTACTS);
    const rows = await this.segments.list(actor, {
      after: SegmentAssignmentCursorSchema.parse(cursor),
    });
    return {
      items: rows.slice(0, 200).flatMap(({ id, name, filter }) => {
        const tag = segmentAssignmentTag(filter);
        return tag ? [{ id, name, tag }] : [];
      }),
      nextCursor: rows.length > 200 ? rows[199].name : null,
    };
  }

  async listSegments(ctx: UseCaseContext) {
    const actor = await this.access.assert(ctx, READ_CONTACTS);
    const segments = await this.segments.list(actor);
    return {
      items: await Promise.all(segments.map((segment) => this.segmentView(actor, segment))),
    };
  }

  async getSegment(ctx: UseCaseContext, id: string): Promise<CrmSegmentDetail> {
    const actor = await this.access.assert(ctx, READ_CONTACTS);
    const segment = await this.segments.findById(actor, id);
    if (!segment) {
      throw new NotFoundError("Segment not found");
    }
    const { summary } = await this.filters.audience(actor, segment.filter);
    return { ...(await this.segmentView(actor, segment)), count: summary.total, audience: summary };
  }

  async addPerson(ctx: UseCaseContext, id: string, raw: unknown) {
    const { personId, idempotencyKey } = AddSegmentPersonSchema.parse(raw);
    const required = [...MANAGE_SEGMENTS, "party.customers.manage"];
    const actor = await this.access.assert(ctx, required);
    return this.commands.runTransactional(
      JSON.stringify([
        "crm.segment.addPerson",
        actor.tenantId,
        actor.workspaceId,
        actor.userId,
        idempotencyKey,
      ]),
      async (tx) => {
        await this.access.assert(ctx, required, tx);
        const segment = await this.segments.findById(actor, id, tx);
        if (!segment) {
          throw new NotFoundError("Segment not found");
        }
        const tag = segmentAssignmentTag(segment.filter);
        if (!tag) {
          throw new ConflictError("Only a single tag filter can be assigned directly");
        }
        const added = await this.personTags.appendPersonTag(actor.tenantId, personId, tag, tx);
        if (added) {
          await this.record(
            actor,
            actor.userId,
            "crm.segment.person_added",
            { type: "crm.segment", id },
            { personId },
            tx
          );
        }
        return { added };
      },
      stableDigest({ id, personId })
    );
  }

  async createSegment(ctx: UseCaseContext, raw: unknown) {
    const input = CreateCrmSegmentSchema.parse(raw);
    const actor = await this.access.assert(ctx, MANAGE_SEGMENTS);
    // Resolve once before saving so an invalid field or oversized filter fails fast.
    await this.filters.count(actor.tenantId, input.filter);
    const { idempotencyKey, ...segment } = input;
    const created = await this.commands.runTransactional(
      JSON.stringify(["crm.segment.create", actor.tenantId, actor.workspaceId, idempotencyKey]),
      async (tx) => {
        await this.access.assert(ctx, MANAGE_SEGMENTS, tx);
        if (await this.segments.findByName(actor, segment.name, tx)) {
          throw new ConflictError("A segment with this name already exists");
        }
        const stored = await this.segments.create(
          actor,
          {
            name: segment.name,
            description: segment.description ?? null,
            filter: segment.filter,
            createdByUserId: actor.userId,
          },
          tx
        );
        await this.record(
          actor,
          actor.userId,
          "crm.segment.created",
          { type: "crm.segment", id: stored.id },
          { name: stored.name },
          tx
        );
        return stored.id;
      },
      stableDigest(segment)
    );
    return this.getSegment(ctx, created);
  }

  async findSegment(scope: CrmWorkspaceScope, segmentId: string) {
    const segment = await this.segments.findById(scope, segmentId);
    if (!segment) {
      throw new NotFoundError("Segment not found");
    }
    return segment;
  }

  /** Recorded bases; contacts missing from the map have no basis. */
  basesFor(tenantId: string, partyIds: string[]) {
    return this.permissions.basesFor(tenantId, partyIds);
  }

  /** Current mail address and merge fields, or null when the contact no longer exists. */
  async contactMergeData(tenantId: string, partyId: string) {
    const identity = await this.parties.getSalesIdentity(tenantId, partyId);
    return identity
      ? {
          displayName: identity.displayName,
          firstName: identity.firstName ?? null,
          lastName: identity.lastName ?? null,
          companyName: identity.organizationName ?? null,
          email: identity.email?.trim() || null,
        }
      : null;
  }

  /** The current audience of a segment, for batch sending. */
  async segmentAudience(scope: CrmWorkspaceScope, segmentId: string) {
    const segment = await this.segments.findById(scope, segmentId);
    if (!segment) {
      throw new NotFoundError("Segment not found");
    }
    return { segment, ...(await this.filters.audience(scope, segment.filter)) };
  }
}
