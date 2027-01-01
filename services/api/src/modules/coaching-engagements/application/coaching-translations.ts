import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  keepsTranslationPlaceholders,
  type CoachingTranslationWorkspace,
  type ReviewCoachingTranslation,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  ID_GENERATOR_TOKEN,
  UNIT_OF_WORK,
  type AuditPort,
  type ClockPort,
  type IdGeneratorPort,
  type TransactionContext,
  type UnitOfWorkPort,
} from "@corely/kernel";
import {
  CoachingTranslationStore,
  type TranslationScope,
} from "../infrastructure/persist/coaching-translation.store";

/** The community limit is lower, so a shared link can never block the workspace's own members. */
const maxPendingSuggestions = { member: 300, community: 200 };
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

type SuggestionInput = { key: string; text: string; contributorName?: string };

/** Workspace translations of the coaching screens. Nothing applies before a reviewer approves it. */
@Injectable()
export class CoachingTranslations {
  constructor(
    private readonly store: CoachingTranslationStore,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(ID_GENERATOR_TOKEN) private readonly ids: IdGeneratorPort
  ) {}

  approved(scope: TranslationScope) {
    return this.store.approved(scope);
  }

  async workspace(scope: TranslationScope): Promise<CoachingTranslationWorkspace> {
    const [approved, suggestions, link] = await Promise.all([
      this.store.approved(scope),
      this.store.suggestions(scope),
      this.store.linkHash(scope),
    ]);
    return { approved, suggestions, communityLinkActive: link !== null };
  }

  suggest(scope: TranslationScope, { key, text }: SuggestionInput) {
    return this.addSuggestion(scope, { key, text }, "member");
  }

  async openCommunity(scope: TranslationScope, token: string) {
    await this.requireLink(scope, token);
    return this.store.approved(scope);
  }

  async suggestFromCommunity(scope: TranslationScope, token: string, input: SuggestionInput) {
    await this.requireLink(scope, token);
    return this.addSuggestion(scope, input, "community");
  }

  async review(
    scope: TranslationScope,
    suggestionId: string,
    input: ReviewCoachingTranslation,
    userId: string
  ) {
    await this.uow.withinTransaction(async (tx) => {
      const suggestion = await this.store.suggestion(scope, suggestionId, tx);
      if (
        suggestion &&
        input.decision === "approve" &&
        !keepsTranslationPlaceholders(input.source, input.text)
      ) {
        throw new BadRequestException("Keep every placeholder from the English text.");
      }
      // Removing the suggestion first lets only one of two simultaneous reviews continue.
      if (!suggestion || !(await this.store.removeSuggestion(scope, suggestionId, tx))) {
        throw new NotFoundException("This suggestion has already been reviewed.");
      }
      if (input.decision === "approve") {
        await this.store.saveApproved(
          scope,
          { key: suggestion.key, text: input.text, source: input.source },
          tx
        );
      }
      await this.log(
        scope,
        userId,
        input.decision === "approve" ? "approved" : "rejected",
        { key: suggestion.key, suggestionId, origin: suggestion.origin },
        tx
      );
    });
  }

  async withdraw(scope: TranslationScope, key: string, userId: string) {
    await this.uow.withinTransaction(async (tx) => {
      await this.store.removeApproved(scope, key, tx);
      await this.log(scope, userId, "withdrawn", { key }, tx);
    });
  }

  /** Creates the link for one language. An earlier link stops working. */
  async createLink(scope: TranslationScope, userId: string): Promise<string> {
    const token = randomBytes(32).toString("hex");
    await this.uow.withinTransaction(async (tx) => {
      await this.store.saveLink(scope, digest(token), tx);
      await this.log(scope, userId, "link_created", {}, tx);
    });
    return token;
  }

  async revokeLink(scope: TranslationScope, userId: string) {
    await this.uow.withinTransaction(async (tx) => {
      await this.store.removeLink(scope, tx);
      await this.log(scope, userId, "link_revoked", {}, tx);
    });
  }

  private async requireLink(scope: TranslationScope, token: string) {
    const expected = await this.store.linkHash(scope);
    if (
      !expected ||
      !timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(digest(token), "hex"))
    ) {
      throw new NotFoundException("This translation link is unavailable. Ask for a new one.");
    }
  }

  private async addSuggestion(
    scope: TranslationScope,
    { key, text, contributorName }: SuggestionInput,
    origin: "member" | "community"
  ) {
    const pending = await this.store.suggestions(scope);
    if (pending.some((item) => item.key === key && item.text === text)) {
      return;
    }
    if (pending.filter((item) => item.origin === origin).length >= maxPendingSuggestions[origin]) {
      throw new ConflictException("Too many suggestions are waiting for review.");
    }
    await this.store.saveSuggestion(scope, {
      id: this.ids.newId(),
      key,
      text,
      contributorName: contributorName || null,
      origin,
      createdAt: this.clock.now().toISOString(),
    });
  }

  private log(
    { tenantId, workspaceId, locale }: TranslationScope,
    userId: string,
    action: string,
    metadata: Record<string, string>,
    tx: TransactionContext
  ) {
    return this.audit.log(
      {
        tenantId,
        userId,
        action: `coaching.translation.${action}`,
        entityType: "CoachingTranslation",
        entityId: `${workspaceId}:${locale}`,
        metadata: { workspaceId, locale, ...metadata },
      },
      tx
    );
  }
}
