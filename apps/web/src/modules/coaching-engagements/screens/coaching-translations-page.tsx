import { useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  corelyLocaleDetails,
  corelyLocales,
  resolveCorelyLocale,
  type CorelyLocale,
} from "@corely/contracts";
import { Button, Label } from "@corely/ui";
import { PageHeader, PageLayout } from "@/shared/crud";
import { coachingApi } from "@/lib/coaching-api";
import { PageLoadingSkeleton } from "@corely/web-shared/shared/components/page-loading-skeleton";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { TranslationCommunityLink } from "../translations/translation-community-link";
import { TranslationEntryList } from "../translations/translation-entry-list";
import { TranslationSuggestions } from "../translations/translation-suggestions";
import { coachingTranslationKeys } from "../translations/use-coaching-translations";
import { useTranslationEntries } from "../translations/use-translation-entries";

const languages = corelyLocales.filter((locale) => locale !== "en");

export function CoachingTranslationsPage() {
  const copy = useUiCopy("ui.coaching-translations");
  const { t, i18n } = useTranslation();
  const id = useId();
  const queries = useQueryClient();
  const { activeWorkspaceId } = useWorkspace();
  const permissions = useEffectivePermissions();
  const canReview = hasPermission(permissions.data?.permissions, "coaching.engagements.manage");
  const [locale, setLocale] = useState<CorelyLocale>(() => {
    const current = resolveCorelyLocale(i18n.language);
    return current === "en" ? "de" : current;
  });
  const workspace = useQuery({
    queryKey: [...coachingTranslationKeys.all, "workspace", activeWorkspaceId, locale],
    queryFn: () => coachingApi.getTranslations(locale),
  });
  const { entries, isError } = useTranslationEntries(locale, workspace.data?.approved);
  const refresh = () => queries.invalidateQueries({ queryKey: coachingTranslationKeys.all });

  return (
    <PageLayout>
      <PageHeader title={copy("title")} subtitle={copy("subtitle")} />
      <div className="max-w-xs space-y-2">
        <Label htmlFor={id}>{copy("language")}</Label>
        <select
          id={id}
          className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
          value={locale}
          onChange={(event) => setLocale(event.target.value as CorelyLocale)}
        >
          {languages.map((language) => (
            <option key={language} value={language} lang={language}>
              {corelyLocaleDetails[language].name}
            </option>
          ))}
        </select>
      </div>
      {(workspace.isError && !workspace.data) || isError ? (
        <div className="space-y-3">
          <p role="alert">{copy("load-error")}</p>
          <Button variant="outline" onClick={() => void refresh()}>
            {t("common.retry")}
          </Button>
        </div>
      ) : !workspace.data || !entries ? (
        <PageLoadingSkeleton />
      ) : (
        <div key={locale} className="space-y-8">
          <TranslationSuggestions
            locale={locale}
            entries={entries}
            suggestions={workspace.data.suggestions}
            canReview={canReview}
            onReviewed={refresh}
          />
          {canReview && (
            <TranslationCommunityLink
              locale={locale}
              active={workspace.data.communityLinkActive}
              onChanged={refresh}
            />
          )}
          <section className="space-y-3" aria-labelledby={id + "-texts"}>
            <h2 id={id + "-texts"} className="text-lg font-semibold">
              {copy("texts-title")}
            </h2>
            <TranslationEntryList
              locale={locale}
              entries={entries}
              onSuggest={async (input) => {
                await coachingApi.suggestTranslation(locale, input);
                await refresh();
              }}
              onWithdraw={
                canReview
                  ? async (key) => {
                      await coachingApi.withdrawTranslation(locale, key);
                      await refresh();
                    }
                  : undefined
              }
            />
          </section>
        </div>
      )}
    </PageLayout>
  );
}
