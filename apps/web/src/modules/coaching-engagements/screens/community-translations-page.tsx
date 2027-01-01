import { useState } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CoachingCommunityTranslationsSchema, resolveCorelyLocale } from "@corely/contracts";
import { Input, Label } from "@corely/ui";
import { defaultApiBaseUrl } from "@corely/web-shared/lib/api-base-url";
import { PageLoadingSkeleton } from "@corely/web-shared/shared/components/page-loading-skeleton";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import { TranslationEntryList } from "../translations/translation-entry-list";
import { useTranslationEntries } from "../translations/use-translation-entries";

async function post(path: string, input: unknown): Promise<unknown> {
  const response = await fetch(defaultApiBaseUrl.replace(/\/$/, "") + path, {
    method: "POST",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw new Error("The translation request failed.");
  }
  return response.json();
}

/** Opened from a link a coach shared. Shows interface text only, never client records. */
export default function CommunityTranslationsPage() {
  const copy = useUiCopy("ui.coaching-translations");
  const { workspaceSlug = "", locale: requested = "" } = useParams();
  const locale = resolveCorelyLocale(requested);
  const path = `/w/${encodeURIComponent(workspaceSlug)}/public/coaching-translations/${locale}`;
  const [token] = useState(() => {
    const fragment = window.location.hash.slice(1);
    return /^[a-f0-9]{64}$/.test(fragment) ? fragment : "";
  });
  const [contributorName, setContributorName] = useState("");
  const available = Boolean(token) && locale !== "en";
  const link = useQuery({
    queryKey: ["community-translations", workspaceSlug, locale],
    enabled: available,
    retry: false,
    gcTime: 0,
    meta: { persist: false },
    queryFn: async () =>
      CoachingCommunityTranslationsSchema.parse(await post(path + "/open", { token })),
  });
  const { entries, isError } = useTranslationEntries(locale, link.data?.translations);

  return (
    <main className="mx-auto w-full max-w-3xl space-y-6 px-5 py-10">
      <meta name="referrer" content="no-referrer" />
      <h1 className="text-2xl font-semibold">{copy("community-title")}</h1>
      {/* A failed refresh keeps the list, so unsent text is not lost. */}
      {!available || (link.isError && !link.data) || isError ? (
        <p role="alert">{copy("community-unavailable")}</p>
      ) : !entries ? (
        <PageLoadingSkeleton />
      ) : (
        <>
          <p>{copy("community-help")}</p>
          <div className="max-w-sm space-y-2">
            <Label htmlFor="contributor-name">{copy("contributor-name")}</Label>
            <Input
              id="contributor-name"
              maxLength={80}
              value={contributorName}
              onChange={(event) => setContributorName(event.target.value)}
            />
          </div>
          <TranslationEntryList
            locale={locale}
            entries={entries}
            onSuggest={(input) => post(path + "/suggestions", { ...input, token, contributorName })}
          />
        </>
      )}
    </main>
  );
}
