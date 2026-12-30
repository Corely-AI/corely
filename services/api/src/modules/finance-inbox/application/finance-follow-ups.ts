import {
  FINANCE_FOLLOW_UP_DUE,
  FinanceFollowUpDueSchema,
  type FinanceFollowUpAction,
  type FinanceFollowUpHistory,
  type FinanceFollowUpItem,
  type FinanceFollowUpList,
  type FinanceFollowUpQuery,
  type FinanceFollowUpReference,
  type FinanceFollowUpSettings,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  ForbiddenError,
  NotFoundError,
  type AuditPort,
  type ClockPort,
  type OutboxPort,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { z } from "zod";
import { CLOCK_PORT_TOKEN } from "../../../shared/ports/clock.port";
import {
  IDEMPOTENCY_STORAGE_PORT_TOKEN,
  type IdempotencyStoragePort,
} from "../../../shared/ports/idempotency-storage.port";
import {
  computeEffectivePermissionSet,
  hasPermission,
} from "../../../shared/permissions/effective-permissions";
import { stableDigest } from "../../../shared/utils/stable-digest";
import {
  CLAIM_FINANCE_INBOX_READER,
  type ClaimFinanceInboxReader,
} from "../../expenses/public/finance-inbox-readers";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { VendorBillReviewService } from "../../purchasing/payment-reconciliation.public";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import { ExecuteFinanceWorkspaceRule } from "./execute-finance-workspace-rule";
import {
  FinanceFollowUpFacts,
  followUpId,
  type FinanceFollowUpFact,
} from "./finance-follow-up-facts";
import {
  dayStartForFollowUp,
  localFollowUpDate,
  outsideFollowUpQuietHours,
} from "./finance-follow-up-schedule";
import {
  FinanceFollowUpStore,
  type FinanceFollowUpScope,
  type StoredFinanceFollowUp,
} from "./finance-follow-up-store";

type Actor = FinanceFollowUpScope & UseCaseContext & { userId: string };
type Notification = FinanceFollowUpScope & {
  userId: string;
  key: string;
  createdAt: string;
  title?: string;
};
const replaySchema = z.object({ fingerprint: z.string() });
const hour = 3_600_000;
const externalDraft =
  "Hello, could you share an update on the open finance item via our usual channel? Thank you.";
const initialRule = { offsetDays: 0, recipientRole: null, recipientUserId: null };
const maxRegisterPages = 4;
const minimumFollowUps = 20;
const defaultSettings: FinanceFollowUpSettings = {
  version: 0,
  active: false,
  timeZone: "UTC",
  quietHours: null,
  rules: { REVIEW: initialRule, PAYMENT: initialRule, CREDIT: initialRule },
  channels: ["IN_APP"],
  maximumAttempts: 2,
  repeatAfterHours: 24,
};

@Injectable()
export class FinanceFollowUps {
  constructor(
    private readonly facts: FinanceFollowUpFacts,
    private readonly store: FinanceFollowUpStore,
    private readonly workspaces: AuthorizeWorkspaceUseCase,
    private readonly permissions: GetWorkspacePermissionsUseCase,
    private readonly billReview: VendorBillReviewService,
    @Inject(CLAIM_FINANCE_INBOX_READER) private readonly claims: ClaimFinanceInboxReader,
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: UnitOfWorkPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(IDEMPOTENCY_STORAGE_PORT_TOKEN) private readonly replays: IdempotencyStoragePort,
    @Optional() private readonly workspaceRules?: ExecuteFinanceWorkspaceRule
  ) {}

  async list(query: FinanceFollowUpQuery, ctx: UseCaseContext): Promise<FinanceFollowUpList> {
    const actor = this.actor(ctx);
    const { canManage } = await this.workspaces.execute(actor);
    const settings = await this.settings(actor);
    const today = localFollowUpDate(this.clock.now(), settings.timeZone);
    const items: FinanceFollowUpItem[] = [];
    let cursor = query.cursor ?? null;
    for (let scanned = 0; scanned < maxRegisterPages; scanned++) {
      const page = await this.facts.page(actor, settings, cursor ?? undefined, query.batchId);
      const visible = await Promise.all(
        page.facts.map(async (fact) => {
          const current = await this.store.get(actor, followUpId(fact.reference));
          if (!current && (!fact.active || fact.dueOn > today)) {
            return null;
          }
          const item = this.item(fact, current, settings, actor, Boolean(canManage), false);
          if (query.state && item.state !== query.state) {
            return null;
          }
          return fact.active && (canManage || (await this.canReceive(actor, fact.reference)))
            ? this.item(fact, current, settings, actor, Boolean(canManage), true)
            : item;
        })
      );
      items.push(...visible.filter((item): item is FinanceFollowUpItem => item !== null));
      cursor = page.nextCursor;
      if (!cursor || items.length >= minimumFollowUps) {
        break;
      }
    }
    return {
      items,
      nextCursor: cursor,
      canManage: Boolean(canManage),
      settings: canManage ? settings : null,
      remindersActive: settings.active && settings.channels.includes("IN_APP"),
      externalDraftsAvailable: settings.channels.includes("EXTERNAL_DRAFT"),
    };
  }

  async configure(input: FinanceFollowUpSettings, ctx: UseCaseContext) {
    const actor = this.actor(ctx);
    return this.unitOfWork.withinTransaction(async (tx) => {
      await this.workspaces.execute({ ...actor, manage: true }, tx);
      await this.store.lock(actor, tx);
      const current = await this.settings(actor, tx);
      if (current.version !== input.version) {
        throw new ConflictException("The follow-up settings changed. Refresh and retry.");
      }
      for (const rule of Object.values(input.rules)) {
        if (rule.recipientUserId) {
          const membership = await this.workspaces.execute(
            {
              ...this.recipient(actor, rule.recipientUserId),
              includeRole: Boolean(rule.recipientRole),
            },
            tx
          );
          if (rule.recipientRole && rule.recipientRole !== membership.role) {
            throw new BadRequestException(
              "The selected recipient does not have the configured workspace role."
            );
          }
        }
      }
      const next = { ...input, version: current.version + 1 };
      await this.store.saveSettings(actor, next, tx);
      await this.record(actor, "settings", "configure", { version: next.version }, tx);
      return next;
    });
  }

  async act(input: FinanceFollowUpAction, key: string, ctx: UseCaseContext) {
    const actor = this.actor(ctx);
    const id = followUpId(input.reference);
    const replayScope = JSON.stringify(["finance.follow-up", actor.workspaceId, actor.userId]);
    const fingerprint = stableDigest(input);
    return this.unitOfWork.withinTransaction(async (tx) => {
      const membership = await this.workspaces.execute(actor, tx);
      await this.store.lock(actor, tx);
      const settings = await this.settings(actor, tx);
      const fact = await this.facts.current(actor, settings, input.reference);
      if (!fact) {
        throw new NotFoundException("The finance item is no longer available.");
      }
      if (!membership.canManage && !(await this.canReceive(actor, input.reference, tx))) {
        throw new ForbiddenException("The owning finance role is required.");
      }
      const current = await this.store.get(actor, id, tx);
      const replay = await this.replays.get(replayScope, actor.tenantId, key, tx);
      if (replay) {
        if (replaySchema.parse(replay.body).fingerprint !== fingerprint) {
          throw new ConflictException("This request key is in use.");
        }
        return {
          item: this.item(fact, current, settings, actor, Boolean(membership.canManage), true),
          draft:
            input.action === "DRAFT_EXTERNAL" && settings.channels.includes("EXTERNAL_DRAFT")
              ? externalDraft
              : null,
        };
      }
      if (
        !fact.active ||
        fact.revision !== input.sourceRevision ||
        (current?.version ?? 0) !== input.version
      ) {
        throw new ConflictException(
          "The finance item changed. Refresh before recording a follow-up."
        );
      }
      if (input.action === "REASSIGN" && !membership.canManage) {
        throw new ForbiddenException(
          "Workspace management access is required to reassign reminders."
        );
      }
      if (input.action === "DRAFT_EXTERNAL" && !settings.channels.includes("EXTERNAL_DRAFT")) {
        throw new ForbiddenException("External drafts are disabled in this workspace.");
      }
      const next = await this.apply(actor, settings, fact, current, input, tx);
      await this.store.save(actor, id, next, tx);
      await this.schedule(actor, id, next, tx);
      await this.record(
        actor,
        id,
        input.action.toLowerCase(),
        {
          version: next.version,
          reason: "reason" in input ? input.reason : null,
        },
        tx
      );
      await this.replays.store(replayScope, actor.tenantId, key, { body: { fingerprint } }, tx);
      return {
        item: this.item(fact, next, settings, actor, Boolean(membership.canManage), true),
        draft: input.action === "DRAFT_EXTERNAL" ? externalDraft : null,
      };
    });
  }

  async deliver(
    tenantId: string,
    payload: unknown,
    notify: (input: Notification, tx: TransactionContext) => Promise<void>
  ) {
    const { workspaceId, id, version } = FinanceFollowUpDueSchema.parse(payload);
    const scope = { tenantId, workspaceId };
    await this.unitOfWork.withinTransaction(async (tx) => {
      await this.store.lock(scope, tx);
      const current = await this.store.get(scope, id, tx);
      if (!current?.tracked || current.version !== version || !current.nextReminderAt) {
        return;
      }
      const settings = await this.settings(scope, tx);
      const actor = this.recipient(scope, current.recipientUserId);
      const now = this.clock.now();
      if (
        !settings.active ||
        !settings.channels.includes("IN_APP") ||
        settings.version !== current.settingsVersion ||
        current.attempts >= settings.maximumAttempts
      ) {
        await this.resolve(actor, id, current, "Workspace reminder settings changed.", tx);
        return;
      }
      const fact = await this.readRecipient(actor, settings, current.reference, tx);
      if (!fact?.active || fact.revision !== current.sourceRevision) {
        await this.resolve(
          actor,
          id,
          current,
          "The owner changed, resolved, or restricted the item.",
          tx
        );
        return;
      }
      const earliest = new Date(Math.max(now.getTime(), Date.parse(current.nextReminderAt)));
      const start = outsideFollowUpQuietHours(earliest, settings);
      if (start > now) {
        const next = {
          ...current,
          version: current.version + 1,
          nextReminderAt: start.toISOString(),
        };
        await this.store.save(actor, id, next, tx);
        await this.schedule(actor, id, next, tx);
        return;
      }
      const attempts = current.attempts + 1;
      const tracked = attempts < settings.maximumAttempts;
      const key = `finance.follow-up:${id}:${version}:${attempts}`;
      const createdAt = now.toISOString();
      const reference = current.reference;
      let title: string | undefined;
      if (reference.kind === "RECORD" && reference.purpose === "REVIEW" && this.workspaceRules) {
        const review = await this.workspaceRules.applyScheduledReview(
          actor,
          { kind: reference.source === "VENDOR_BILL" ? "BILL" : "CLAIM", id: reference.id },
          { revision: fact.revision, key, createdAt },
          async () => {
            const latest = await this.readRecipient(actor, settings, reference, tx);
            return latest?.active === true && latest.revision === fact.revision;
          },
          tx
        );
        if (!review.send) {
          await this.resolve(
            actor,
            id,
            current,
            "The owner changed, resolved, or restricted the item.",
            tx
          );
          return;
        }
        title = review.title;
      }
      await notify(
        {
          ...scope,
          userId: actor.userId,
          key,
          createdAt,
          title,
        },
        tx
      );
      const next: StoredFinanceFollowUp = {
        ...current,
        version: current.version + 1,
        state: "DUE",
        tracked,
        attempts,
        snoozedUntil: null,
        nextReminderAt: tracked
          ? outsideFollowUpQuietHours(
              new Date(now.getTime() + settings.repeatAfterHours * hour),
              settings
            ).toISOString()
          : null,
        history: this.history(current, "REMINDER", now),
      };
      await this.store.save(actor, id, next, tx);
      await this.schedule(actor, id, next, tx);
    });
  }

  private async apply(
    actor: Actor,
    settings: FinanceFollowUpSettings,
    fact: FinanceFollowUpFact,
    current: StoredFinanceFollowUp | null,
    input: FinanceFollowUpAction,
    tx: TransactionContext
  ): Promise<StoredFinanceFollowUp> {
    const now = this.clock.now();
    const previous = current?.sourceRevision === fact.revision ? current : null;
    if (input.action === "DRAFT_EXTERNAL" && previous) {
      return {
        ...previous,
        version: previous.version + 1,
        history: this.history(previous, input.action, now),
      };
    }
    const recipientUserId =
      input.action === "REASSIGN"
        ? input.recipientUserId
        : (previous?.recipientUserId ??
          settings.rules[fact.reference.purpose].recipientUserId ??
          actor.userId);
    if (
      input.action === "TRACK" ||
      input.action === "REASSIGN" ||
      (input.action === "SNOOZE" && previous?.tracked)
    ) {
      const recipient = this.recipient(actor, recipientUserId);
      const candidate = await this.readRecipient(recipient, settings, fact.reference, tx);
      if (!candidate?.active || candidate.revision !== fact.revision) {
        throw new ForbiddenException("The recipient cannot act on the current finance item.");
      }
    }
    const starting = input.action === "TRACK" || input.action === "REASSIGN";
    const snoozedUntil =
      input.action === "SNOOZE" ? input.until : starting ? null : (previous?.snoozedUntil ?? null);
    if (input.action === "SNOOZE" && input.until <= localFollowUpDate(now, settings.timeZone)) {
      throw new BadRequestException("Choose a snooze date after today.");
    }
    const attempts = previous?.settingsVersion === settings.version ? previous.attempts : 0;
    if (
      input.action === "TRACK" &&
      (!settings.active ||
        !settings.channels.includes("IN_APP") ||
        attempts >= settings.maximumAttempts)
    ) {
      throw new ConflictException(
        "In-app reminders are disabled or have reached their attempt limit."
      );
    }
    const tracked =
      input.action !== "DISMISS" &&
      (input.action === "TRACK" || Boolean(previous?.tracked)) &&
      settings.active &&
      settings.channels.includes("IN_APP") &&
      attempts < settings.maximumAttempts;
    const start = snoozedUntil
      ? dayStartForFollowUp(snoozedUntil, settings.timeZone)
      : starting || !previous?.nextReminderAt
        ? dayStartForFollowUp(fact.dueOn, settings.timeZone)
        : new Date(previous.nextReminderAt);
    const earliest = new Date(Math.max(now.getTime(), start.getTime()));
    return {
      reference: fact.reference,
      sourceRevision: fact.revision,
      dueOn: fact.dueOn,
      version: (current?.version ?? 0) + 1,
      settingsVersion: settings.version,
      recipientUserId,
      state:
        input.action === "DRAFT_EXTERNAL" && previous
          ? previous.state
          : input.action === "DISMISS"
            ? "DISMISSED"
            : snoozedUntil
              ? "SNOOZED"
              : "DUE",
      tracked,
      attempts,
      snoozedUntil: input.action === "DISMISS" ? null : snoozedUntil,
      nextReminderAt: tracked ? outsideFollowUpQuietHours(earliest, settings).toISOString() : null,
      history: this.history(current, input.action, now, "reason" in input ? input.reason : null),
    };
  }

  private async readRecipient(
    actor: Actor,
    settings: FinanceFollowUpSettings,
    reference: FinanceFollowUpReference,
    tx: TransactionContext
  ) {
    try {
      const { recipientRole } = settings.rules[reference.purpose];
      const membership = await this.workspaces.execute(
        { ...actor, includeRole: Boolean(recipientRole) },
        tx
      );
      if (recipientRole && recipientRole !== membership.role) {
        return null;
      }
      if (!(await this.canReceive(actor, reference, tx))) {
        return null;
      }
      return await this.facts.current(actor, settings, reference);
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof ForbiddenError ||
        error instanceof NotFoundException ||
        error instanceof NotFoundError
      ) {
        return null;
      }
      throw error;
    }
  }

  private async canReceive(
    actor: Actor,
    reference: FinanceFollowUpReference,
    tx?: TransactionContext
  ) {
    const claimId =
      reference.kind === "RECORD"
        ? reference.source === "CLAIM"
          ? reference.id
          : null
        : reference.source.kind === "CLAIM"
          ? reference.source.id
          : null;
    if (claimId) {
      return this.claims.canReceiveFinanceFollowUp(
        actor,
        claimId,
        reference.purpose === "REVIEW" ? "REVIEW" : "PAYMENT",
        tx
      );
    }
    if (reference.kind === "RECORD" && reference.purpose === "REVIEW") {
      return this.billReview.canReceiveReviewReminder(actor, reference.id, tx);
    }
    const { permissions } = await this.permissions.execute(actor, tx);
    const grants = computeEffectivePermissionSet([
      ...(permissions.allowAll ? [{ key: "*", effect: "ALLOW" as const }] : []),
      ...permissions.allowed.map((key) => ({ key, effect: "ALLOW" as const })),
      ...permissions.denied.map((key) => ({ key, effect: "DENY" as const })),
    ]);
    return hasPermission(grants, "purchasing.read") && hasPermission(grants, "purchasing.write");
  }

  private item(
    fact: FinanceFollowUpFact,
    current: StoredFinanceFollowUp | null,
    settings: FinanceFollowUpSettings,
    actor: Actor,
    canManage: boolean,
    canAct: boolean
  ): FinanceFollowUpItem {
    const same = current?.sourceRevision === fact.revision ? current : null;
    const scheduled = fact.active && same?.settingsVersion === settings.version ? same : null;
    return {
      reference: fact.reference,
      label: fact.label,
      sourceRevision: fact.revision,
      version: current?.version ?? 0,
      dueOn: fact.dueOn,
      state: !fact.active ? "RESOLVED" : same && same.state !== "RESOLVED" ? same.state : "DUE",
      nextReminderAt: scheduled?.nextReminderAt ?? null,
      snoozedUntil: same?.snoozedUntil ?? null,
      attempts: same?.attempts ?? 0,
      canAct: canAct && fact.active,
      canTrack:
        canAct &&
        fact.active &&
        settings.active &&
        settings.channels.includes("IN_APP") &&
        !scheduled?.nextReminderAt &&
        (scheduled?.attempts ?? 0) < settings.maximumAttempts,
      recipientUserId:
        canManage || current?.recipientUserId === actor.userId
          ? (current?.recipientUserId ?? null)
          : null,
      history:
        canManage || current?.recipientUserId === actor.userId ? (current?.history ?? []) : [],
    };
  }

  private async resolve(
    actor: Actor,
    id: string,
    current: StoredFinanceFollowUp,
    reason: string,
    tx: TransactionContext
  ) {
    const next: StoredFinanceFollowUp = {
      ...current,
      version: current.version + 1,
      state: "RESOLVED",
      tracked: false,
      nextReminderAt: null,
      snoozedUntil: null,
      history: this.history(current, "RESOLVED", this.clock.now(), reason),
    };
    await this.store.save(actor, id, next, tx);
  }

  private schedule(
    scope: FinanceFollowUpScope,
    id: string,
    next: StoredFinanceFollowUp,
    tx: TransactionContext
  ) {
    if (next.nextReminderAt) {
      return this.outbox.enqueue(
        {
          eventType: FINANCE_FOLLOW_UP_DUE,
          tenantId: scope.tenantId,
          payload: { workspaceId: scope.workspaceId, id, version: next.version },
          availableAt: new Date(next.nextReminderAt),
          dispatch: "outbox-only",
        },
        tx
      );
    }
  }

  private history(
    current: StoredFinanceFollowUp | null,
    action: FinanceFollowUpHistory["action"],
    now: Date,
    reason: string | null = null
  ) {
    return [...(current?.history ?? []).slice(-29), { action, at: now.toISOString(), reason }];
  }

  private async settings(scope: FinanceFollowUpScope, tx?: TransactionContext) {
    return (await this.store.settings(scope, tx)) ?? defaultSettings;
  }

  private record(
    actor: Actor,
    id: string,
    action: string,
    metadata: { version: number; reason?: string | null },
    tx: TransactionContext
  ) {
    return this.audit.log(
      {
        tenantId: actor.tenantId,
        userId: actor.userId,
        action: `finance.follow-up.${action}`,
        entityType: "FinanceFollowUp",
        entityId: id,
        metadata: { ...metadata, workspaceId: actor.workspaceId },
      },
      tx
    );
  }

  private recipient(scope: FinanceFollowUpScope, userId: string): Actor {
    return { tenantId: scope.tenantId, workspaceId: scope.workspaceId, userId };
  }

  private actor(ctx: UseCaseContext): Actor {
    if (!ctx.tenantId || !ctx.workspaceId || !ctx.userId) {
      throw new ForbiddenException("Select an authorized workspace.");
    }
    return { ...ctx, tenantId: ctx.tenantId, workspaceId: ctx.workspaceId, userId: ctx.userId };
  }
}
