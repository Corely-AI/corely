import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Card, CardContent, LoadingSkeleton } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import { crmSearchApi } from "@corely/web-shared/lib/crm-search-api";
import { useCrmSearchScope } from "../hooks/use-crm-favorites";
import { CrmNoteBody } from "../components/crm-note-body";
import { CrmNoteControls } from "../components/crm-note-controls";
import { CrmFavoriteButton } from "../components/crm-search-ui";
import { ImportError } from "../components/crm-import-ui";
export default function CrmNotePage() {
  const { id = "" } = useParams();
  const { t, i18n } = useTranslation();
  const { key } = useCrmSearchScope();
  const query = useQuery({
    queryKey: key("note", id),
    queryFn: ({ signal }) => crmSearchApi.note(id, signal),
    meta: { persist: false },
  });
  if (query.isPending) {
    return (
      <PageLayout>
        <LoadingSkeleton variant="detail" withHeading label={t("common.loading")} />
      </PageLayout>
    );
  }
  if (query.isError) {
    return (
      <PageLayout>
        <ImportError error={query.error} retry={() => void query.refetch()} />
      </PageLayout>
    );
  }
  const note = query.data;
  const updatedAt = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(note.updatedAt));
  return (
    <PageLayout>
      <PageHeader
        title={note.subject || t("crm.search.untitled")}
        subtitle={`${t("crm.search.types.NOTES")} · ${updatedAt}`}
        back={{ to: "/crm/search", label: t("crm.search.back") }}
        actions={<CrmFavoriteButton target={{ type: "NOTES", id }} title={note.subject} />}
      />
      <Card>
        <CardContent className="pt-6 space-y-5">
          {note.body && (
            <div className="min-w-0 max-w-prose break-words">
              <CrmNoteBody body={note.body} />
            </div>
          )}
          <CrmNoteControls
            item={{
              id: note.id,
              type: "NOTE",
              timestamp: note.createdAt,
              subject: note.subject,
              body: note.body,
              actorUserId: note.createdByUserId,
              metadata: { pinned: note.pinned, attachments: note.attachments },
            }}
          />
        </CardContent>
      </Card>
    </PageLayout>
  );
}
