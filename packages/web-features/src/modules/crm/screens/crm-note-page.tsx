import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, Card, CardContent, LoadingSkeleton } from "@corely/ui";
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
  if (query.isPending)
    {return <LoadingSkeleton className="p-6" variant="detail" label={t("common.loading")} />;}
  if (query.isError)
    {return (
      <div className="p-6">
        <ImportError error={query.error} retry={() => void query.refetch()} />
      </div>
    );}
  const note = query.data;
  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6 lg:p-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-sm text-muted-foreground">{t("crm.search.types.NOTES")}</p>
          <h1 className="break-words text-h1">{note.subject || t("crm.search.untitled")}</h1>
          <p className="text-sm text-muted-foreground">
            {new Intl.DateTimeFormat(i18n.language, {
              dateStyle: "medium",
              timeStyle: "short",
            }).format(new Date(note.updatedAt))}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CrmFavoriteButton target={{ type: "NOTES", id }} title={note.subject} />
          <Button asChild variant="outline">
            <Link to="/crm/search">{t("crm.search.back")}</Link>
          </Button>
        </div>
      </div>
      <Card>
        <CardContent className="pt-6 space-y-5">
          {note.body && (
            <div className="min-w-0 break-words">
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
    </div>
  );
}
