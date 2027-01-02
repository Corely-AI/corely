import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button, LoadingSkeleton } from "@corely/ui";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { PageLayout, PageHeader } from "@corely/web-shared/shared/crud";
import { createHiringClient, denied, type HiringClient } from "./hiring-client";
import { HiringContext } from "./hiring-context";
import messages from "./hiring-copy.json";
import { OpeningForm, OpeningList } from "./openings";
import { OpeningDetail } from "./opening-detail";

type View = "list" | "create" | "detail" | "edit";
export function HiringPage({ view }: { view: View }) {
  const { activeWorkspaceId } = useWorkspace();
  const { user } = useAuth();
  const { i18n } = useTranslation();
  const { openingId } = useParams();
  const scope = JSON.stringify([user?.userId, user?.activeTenantId, activeWorkspaceId]);
  const client = useMemo(
    () => createHiringClient(apiClient, activeWorkspaceId ?? ""),
    [activeWorkspaceId]
  );
  return (
    <HiringScreen
      key={JSON.stringify([scope, view, openingId])}
      client={client}
      view={view}
      locale={i18n.language}
      scope={scope}
      openingId={openingId}
    />
  );
}

export function HiringScreen({
  client,
  locale,
  scope,
  view,
  openingId,
}: {
  client: HiringClient;
  locale: string;
  scope: string;
  view: View;
  openingId?: string;
}) {
  const language = locale.split("-")[0];
  const t = language === "de" ? messages.de : language === "vi" ? messages.vi : messages.en;
  const [revoked, setRevoked] = useState(false);
  const queryClient = useQueryClient();
  // Never include candidate data in the offline query snapshot.
  const queryKey = useMemo(() => ["hiring", scope, view, openingId], [scope, view, openingId]);
  const { data, error, refetch } = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const readAt = performance.now();
      return { ...(await client.load(signal)), readAt };
    },
    retry: false,
    meta: { persist: false },
    gcTime: 0,
    staleTime: 0,
    enabled: !revoked,
    refetchOnWindowFocus: "always",
  });
  // An open tab may outlive a candidate's retention period. Use elapsed time
  // from the server snapshot so an incorrect device clock cannot change the deadline.
  useEffect(() => {
    if (!data?.serverNow || error || revoked) {
      return;
    }
    const origin = Date.parse(data.serverNow);
    const due = data.candidates.reduce(
      (first, c) => (c.retentionAt ? Math.min(first, Date.parse(c.retentionAt)) : first),
      Infinity
    );
    if (!Number.isFinite(due)) {
      return;
    }
    const snapshot = data;
    let timer: number;
    function expire() {
      const now = origin + performance.now() - snapshot.readAt;
      if (due > now) {
        timer = window.setTimeout(expire, Math.min(2147483647, Math.ceil(due - now)));
        return;
      }
      queryClient.setQueryData<typeof snapshot>(queryKey, (current) =>
        current === snapshot
          ? {
              ...snapshot,
              candidates: snapshot.candidates.filter(
                (c) => !c.retentionAt || Date.parse(c.retentionAt) > now
              ),
            }
          : undefined
      );
    }
    expire();
    return () => window.clearTimeout(timer);
  }, [data, error, revoked, queryClient, queryKey]);
  // A 403 after a successful read must also evict previously loaded private data.
  useEffect(() => {
    if (revoked || denied(error)) {
      setRevoked(true);
      queryClient.removeQueries({ queryKey: ["hiring", scope] });
    }
  }, [revoked, error, queryClient, scope]);
  const opening = data?.openings.find((o) => o.id === openingId);
  const forbidden =
    revoked ||
    denied(error) ||
    Boolean(data && !data.canManage && (view === "create" || view === "edit"));
  useEffect(() => {
    if (error) {
      toast.error(denied(error) ? t.denied : t.loadError);
    }
  }, [error, t]);
  if (forbidden || !data || (!opening && (view === "detail" || view === "edit"))) {
    return (
      <PageLayout>
        <PageHeader
          title={view === "create" ? t.add : view === "edit" ? t.edit : t.title}
          back={view === "list" ? undefined : { label: t.title, to: "/hiring" }}
        />
        {forbidden ? (
          <p role="alert">{t.denied}</p>
        ) : error ? (
          <div role="alert" className="space-y-3">
            <p>{t.loadError}</p>
            <Button variant="outline" onClick={() => void refetch()}>
              {t.retry}
            </Button>
          </div>
        ) : !data ? (
          <LoadingSkeleton
            variant={view === "list" || view === "detail" ? view : "form"}
            label={t.loading}
          />
        ) : (
          <p role="alert">{t.missing}</p>
        )}
      </PageLayout>
    );
  }
  return (
    <HiringContext.Provider
      value={{
        client,
        locale,
        t,
        register: data,
        refresh: refetch,
        revoke: () => setRevoked(true),
      }}
    >
      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
          <span>{t.loadError}</span>
          <Button type="button" variant="outline" onClick={() => void refetch()}>
            {t.retry}
          </Button>
        </div>
      )}
      {view === "list" ? (
        <OpeningList />
      ) : view === "detail" && opening ? (
        <OpeningDetail opening={opening} />
      ) : (
        <OpeningForm key={opening?.id} opening={opening} />
      )}
    </HiringContext.Provider>
  );
}
