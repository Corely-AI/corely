import { Inject, Injectable } from "@nestjs/common";
import {
  ApprovedCoachingTranslationSchema,
  CoachingTranslationSuggestionSchema,
  type ApprovedCoachingTranslation,
  type CoachingTranslationSuggestion,
} from "@corely/contracts";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { z } from "zod";

export type TranslationScope = { tenantId: string; workspaceId: string; locale: string };
type Area = "approved" | "suggestions" | "link";

const recordNotFound = "P2025";
const linkSchema = z.object({ hash: z.string().regex(/^[a-f0-9]{64}$/) });

@Injectable()
export class CoachingTranslationStore {
  constructor(@Inject(EXT_KV_PORT) private readonly storage: ExtKvPort) {}

  async approved(scope: TranslationScope): Promise<ApprovedCoachingTranslation[]> {
    return (await this.storage.list(this.area(scope, "approved"))).flatMap(({ value }) => {
      const parsed = ApprovedCoachingTranslationSchema.safeParse(value);
      return parsed.success ? [parsed.data as ApprovedCoachingTranslation] : [];
    });
  }

  async saveApproved(
    scope: TranslationScope,
    value: ApprovedCoachingTranslation,
    tx: TransactionContext
  ) {
    await this.storage.set({ ...this.area(scope, "approved"), key: value.key, value }, tx);
  }

  async removeApproved(scope: TranslationScope, key: string, tx: TransactionContext) {
    await this.remove({ ...this.area(scope, "approved"), key }, tx);
  }

  async suggestions(scope: TranslationScope): Promise<CoachingTranslationSuggestion[]> {
    return (await this.storage.list(this.area(scope, "suggestions")))
      .flatMap(({ value }) => {
        const parsed = CoachingTranslationSuggestionSchema.safeParse(value);
        return parsed.success ? [parsed.data as CoachingTranslationSuggestion] : [];
      })
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }

  async suggestion(scope: TranslationScope, id: string, tx: TransactionContext) {
    const entry = await this.storage.get({ ...this.area(scope, "suggestions"), key: id }, tx);
    const parsed = CoachingTranslationSuggestionSchema.safeParse(entry?.value);
    return parsed.success ? (parsed.data as CoachingTranslationSuggestion) : null;
  }

  async saveSuggestion(scope: TranslationScope, value: CoachingTranslationSuggestion) {
    await this.storage.set({ ...this.area(scope, "suggestions"), key: value.id, value });
  }

  async removeSuggestion(scope: TranslationScope, id: string, tx: TransactionContext) {
    return this.remove({ ...this.area(scope, "suggestions"), key: id }, tx);
  }

  async linkHash(scope: TranslationScope): Promise<string | null> {
    const entry = await this.storage.get({ ...this.area(scope, "link"), key: "active" });
    const parsed = linkSchema.safeParse(entry?.value);
    return parsed.success ? parsed.data.hash : null;
  }

  async saveLink(scope: TranslationScope, hash: string, tx: TransactionContext) {
    await this.storage.set({ ...this.area(scope, "link"), key: "active", value: { hash } }, tx);
  }

  async removeLink(scope: TranslationScope, tx: TransactionContext) {
    await this.remove({ ...this.area(scope, "link"), key: "active" }, tx);
  }

  /** Returns whether this call removed the row. Someone else may remove it at the same time. */
  private async remove(input: Parameters<ExtKvPort["get"]>[0], tx: TransactionContext) {
    if (!(await this.storage.get(input, tx))) {
      return false;
    }
    try {
      await this.storage.delete(input, tx);
      return true;
    } catch (error) {
      if ((error as { code?: unknown }).code === recordNotFound) {
        return false;
      }
      throw error;
    }
  }

  private area({ tenantId, workspaceId, locale }: TranslationScope, area: Area) {
    return {
      tenantId,
      moduleId: "coaching-engagements",
      scope: `workspace:${workspaceId}:translations:${locale}:${area}`,
    };
  }
}
