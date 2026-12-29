import { useRef, useState } from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, Input, Label, Textarea, LoadingSkeleton } from "@corely/ui";
import { useTranslation } from "react-i18next";
import { normalizeError } from "@corely/api-client";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { withWorkspace } from "@corely/web-shared/shared/workspaces/workspace-query-keys";
import { TimelineView } from "./TimelineView";
import { CrmPinnedNotes } from "./crm-pinned-notes";

export function CrmPartyTimeline({
  partyId,
  leadId,
}: { partyId: string; leadId?: never } | { leadId: string; partyId?: never }) {
  const type = leadId ? "lead" : "party";
  const recordId = leadId ?? partyId;
  const { t } = useTranslation();
  const client = useQueryClient();
  const { activeWorkspaceId } = useWorkspace();
  const { data: access } = useEffectivePermissions();
  const permitted = hasPermission(access?.permissions, "crm.activities.read");
  const canManage = hasPermission(access?.permissions, "crm.activities.manage");
  const [subject, setSubject] = useState("");
  const replay = useRef<{ signature: string; key: string }>();
  const [body, setBody] = useState("");
  const query = useInfiniteQuery({
    queryKey: withWorkspace(
      ["crm-party-timeline", type, recordId, access?.permissions],
      activeWorkspaceId
    ),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      crmApi.getTimeline(type, recordId, { cursor: pageParam, pageSize: 20 }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: permitted,
    meta: { persist: false },
  });
  const create = useMutation({
    mutationFn: () => {
      const signature = JSON.stringify([type, recordId, subject.trim(), body.trim()]);
      if (replay.current?.signature !== signature) {
        replay.current = { signature, key: crypto.randomUUID() };
      }
      return crmApi.createActivity({
        type: "NOTE",
        subject: subject.trim(),
        body: body.trim() || undefined,
        partyId,
        leadId,
        idempotencyKey: replay.current.key,
      });
    },
    onSuccess: () => {
      replay.current = undefined;
      setSubject("");
      setBody("");
      void client.invalidateQueries();
    },
  });
  if (!permitted) {
    return null;
  }
  return (
    <div className="space-y-4">
      <CrmPinnedNotes entityType={type} entityId={recordId} />
      <section className="rounded-lg border bg-card p-5 space-y-4">
        <h2 className="text-lg font-semibold">{t("crm.timeline.title")}</h2>
        {canManage && (
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              create.mutate();
            }}
          >
            <Label htmlFor="party-note-subject">{t("crm.notes.subject")}</Label>
            <Input
              id="party-note-subject"
              maxLength={300}
              required
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
            />
            <Label htmlFor="party-note-body">{t("crm.notes.body")}</Label>
            <Textarea
              id="party-note-body"
              maxLength={20000}
              value={body}
              onChange={(event) => setBody(event.target.value)}
            />
            <Button type="submit" disabled={create.isPending || !subject.trim()}>
              {t("crm.notes.add")}
            </Button>
            {create.isError && <p role="alert">{normalizeError(create.error).detail}</p>}
          </form>
        )}
        {query.isPending ? (
          <LoadingSkeleton variant="cards" label={t("common.loading")} />
        ) : query.isError ? (
          <Button variant="outline" onClick={() => void query.refetch()}>
            {t("common.retry")}
          </Button>
        ) : (
          <TimelineView
            target={{ type, id: recordId }}
            items={query.data.pages.flatMap((page) => page.items)}
            onDraftSent={() => void query.refetch()}
          />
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
    </div>
  );
}
