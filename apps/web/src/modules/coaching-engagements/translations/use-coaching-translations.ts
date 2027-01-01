import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  ApprovedCoachingTranslationsOutputSchema,
  resolveCorelyLocale,
  type ApprovedCoachingTranslation,
} from "@corely/contracts";
import { coachingApi } from "@/lib/coaching-api";
import { defaultApiBaseUrl } from "@corely/web-shared/lib/api-base-url";
import { applyCatalogOverrides } from "@corely/web-shared/shared/i18n/catalog-overrides";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";

export const coachingTranslationKeys = {
  all: ["coaching-translations"],
  approved: (source: string, locale: string) => [
    "coaching-translations",
    "approved",
    source,
    locale,
  ],
};

/** Shipped text stays in place until approved text arrives, and when it cannot be loaded. */
function useApprovedTranslations(
  source: string | undefined,
  load: (locale: string) => Promise<ApprovedCoachingTranslation[]>
) {
  const { i18n } = useTranslation();
  const locale = resolveCorelyLocale(i18n.language);
  const { data } = useQuery({
    queryKey: coachingTranslationKeys.approved(source ?? "", locale),
    queryFn: () => load(locale),
    enabled: Boolean(source) && locale !== "en",
    staleTime: 5 * 60_000,
    // A reload shows withdrawn text as withdrawn.
    meta: { persist: false },
    retry: false,
  });
  useEffect(() => {
    if (!data) {
      return;
    }
    void applyCatalogOverrides(locale, data);
    // Another workspace must not show these texts, even when its own cannot be loaded.
    return () => void applyCatalogOverrides(locale, []);
  }, [data, locale]);
}

async function loadPublic(path: string) {
  const response = await fetch(defaultApiBaseUrl.replace(/\/$/, "") + path, {
    referrerPolicy: "no-referrer",
  });
  if (!response.ok) {
    throw new Error("Workspace translations are unavailable.");
  }
  return ApprovedCoachingTranslationsOutputSchema.parse(await response.json()).translations;
}

export function useWorkspacePageTranslations(workspaceSlug: string) {
  useApprovedTranslations(workspaceSlug && `workspace:${workspaceSlug}`, (locale) =>
    loadPublic(`/w/${encodeURIComponent(workspaceSlug)}/public/coaching-translations/${locale}`)
  );
}

export function useSessionPageTranslations(sessionId: string) {
  useApprovedTranslations(sessionId && `session:${sessionId}`, (locale) =>
    loadPublic(`/coaching/public/sessions/${encodeURIComponent(sessionId)}/translations/${locale}`)
  );
}

/** Keeps the signed-in app on the active workspace's approved coaching translations. */
export function CoachingTranslationSync() {
  const { activeWorkspaceId } = useWorkspace();
  useApprovedTranslations(activeWorkspaceId ? `app:${activeWorkspaceId}` : undefined, (locale) =>
    coachingApi.getApprovedTranslations(locale)
  );
  return null;
}
