import { useInfiniteQuery } from "@tanstack/react-query";
import { Button, LoadingSkeleton } from "@corely/ui";
import { useTranslation } from "react-i18next";
import { crmNotesApi } from "@corely/web-shared/lib/crm-notes-api";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { withWorkspace } from "@corely/web-shared/shared/workspaces/workspace-query-keys";
import { TimelineView } from "./TimelineView";

export function CrmPinnedNotes({
  entityType,
  entityId,
}: {
  entityType: "party" | "deal" | "lead";
  entityId: string;
}) {
  const { t } = useTranslation();
  const { activeWorkspaceId } = useWorkspace();
  const { data: access } = useEffectivePermissions();
  const permitted = hasPermission(access?.permissions, "crm.activities.read");
  const query = useInfiniteQuery({
    queryKey: withWorkspace(
      ["crm-pinned-notes", entityType, entityId, access?.permissions],
      activeWorkspaceId
    ),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => crmNotesApi.pinned(entityType, entityId, pageParam),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: permitted,
    meta: { persist: false },
  });
  if (!permitted) {
    return null;
  }
  const items =
    query.data?.pages
      .flatMap((page) => page.items)
      .map((activity) => ({
        id: activity.id,
        type: "ACTIVITY" as const,
        timestamp: activity.activityDate ?? activity.createdAt,
        subject: activity.subject,
        body: activity.body,
        actorUserId: activity.createdByUserId,
        metadata: { activityType: "NOTE", pinned: true, attachments: activity.attachments ?? [] },
      })) ?? [];
  if (query.isSuccess && items.length === 0) {
    return null;
  }
  return (
    <section className="rounded-lg border bg-card p-5 space-y-3" aria-label={t("crm.notes.pinned")}>
      <h2 className="font-semibold">{t("crm.notes.pinned")}</h2>
      {query.isPending ? (
        <LoadingSkeleton variant="cards" label={t("common.loading")} />
      ) : query.isError ? (
        <Button variant="outline" onClick={() => void query.refetch()}>
          {t("common.retry")}
        </Button>
      ) : (
        <TimelineView items={items} />
      )}
      {query.hasNextPage && (
        <Button
          variant="outline"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {t("crm.notes.loadMore")}
        </Button>
      )}
    </section>
  );
}
