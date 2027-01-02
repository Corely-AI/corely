import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarClock } from "lucide-react";
import { toast } from "sonner";
import {
  Badge,
  Button,
  EmptyState,
  Input,
  Label,
  LoadingSkeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@corely/ui";
import {
  CrudListPageLayout,
  CrudRowActions,
  PageHeader,
  PageLayout,
} from "@corely/web-shared/shared/crud";
import {
  TEAM_MEETINGS_LIMITS,
  type TeamMeetingList,
  type TeamMeetingSummary,
} from "@corely/contracts";
import type { TeamMeetingListFilter, TeamMeetingsClient } from "./team-meetings-client";
import {
  fill,
  formatInstant,
  statusOf,
  teamMeetingsCopy,
  type TeamMeetingsCopy,
} from "./team-meetings-copy";
import { personName } from "./meeting-form";

const selectClass = "h-10 rounded-md border bg-background px-3";

export function agendaProgress(t: TeamMeetingsCopy, meeting: TeamMeetingSummary): string {
  return meeting.agendaItemCount === 0
    ? t.agendaNone
    : fill(t.agendaOpen, { open: meeting.openAgendaItemCount, total: meeting.agendaItemCount });
}

export function MeetingList({
  client,
  locale = "en",
  basePath = "/team-meetings",
}: {
  client: TeamMeetingsClient;
  locale?: string;
  basePath?: string;
}) {
  const t = teamMeetingsCopy(locale);
  const [filter, setFilter] = useState<TeamMeetingListFilter>({ q: "", when: "upcoming", page: 1 });
  const [search, setSearch] = useState("");
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<TeamMeetingList>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<"denied" | "error" | "">("");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    void client
      .list(filter, controller.signal)
      .then((result) => !controller.signal.aborted && setData(result))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setData(undefined);
          const kind = [401, 403].includes(statusOf(error)) ? "denied" : "error";
          setLoadError(kind);
          toast.error(t[kind]);
        }
      })
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [client, filter, revision, t]);

  const change = (patch: Partial<TeamMeetingListFilter>) =>
    setFilter((current) => ({ ...current, page: 1, ...patch }));

  if (loadError === "denied") {
    return (
      <PageLayout>
        <PageHeader title={t.title} />
        <p role="alert">{t.denied}</p>
      </PageLayout>
    );
  }
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const searched = Boolean(filter.q.trim());
  const empty = data?.items.length === 0;
  const canCreate = Boolean(data?.access.canCreate);
  const newMeeting = (
    <Button asChild>
      <Link to={`${basePath}/new`}>{t.newMeeting}</Link>
    </Button>
  );
  const offerNew = canCreate && (!empty || searched || filter.page > 1);
  return (
    <CrudListPageLayout
      title={t.title}
      subtitle={t.intro}
      primaryAction={
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link to={`${basePath}/decisions`}>{t.findDecision}</Link>
          </Button>
          {offerNew && newMeeting}
        </div>
      }
      afterHeading={
        data && !canCreate ? (
          <p className="text-sm text-muted-foreground">{t.noStaffProfile}</p>
        ) : null
      }
      toolbar={
        <form
          className="flex w-full flex-wrap items-end gap-3"
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            change({ q: search });
          }}
        >
          <div className="grid min-w-0 flex-1 gap-1 sm:max-w-sm">
            <Label htmlFor="team-meetings-search">{t.search}</Label>
            <Input
              id="team-meetings-search"
              type="search"
              maxLength={TEAM_MEETINGS_LIMITS.searchMax}
              placeholder={t.searchPlaceholder}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <Button type="submit" variant="outline">
            {t.search}
          </Button>
          <div className="grid gap-1">
            <Label htmlFor="team-meetings-when">{t.whenFilter}</Label>
            <select
              id="team-meetings-when"
              className={selectClass}
              value={filter.when}
              onChange={(event) =>
                change({ when: event.target.value as TeamMeetingListFilter["when"] })
              }
            >
              <option value="upcoming">{t.whenUpcoming}</option>
              <option value="past">{t.whenPast}</option>
              <option value="all">{t.whenAll}</option>
            </select>
          </div>
        </form>
      }
    >
      {loading ? (
        <LoadingSkeleton variant="list" label={t.loading} />
      ) : loadError ? (
        <div className="space-y-3 p-6" role="alert">
          <p>{t.error}</p>
          <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
            {t.retry}
          </Button>
        </div>
      ) : empty ? (
        <EmptyState
          icon={CalendarClock}
          title={
            searched
              ? t.emptySearch
              : { upcoming: t.emptyUpcoming, past: t.emptyPast, all: t.emptyAll }[filter.when]
          }
          description={
            searched ? t.emptySearchHint : canCreate ? t.emptyCreateHint : t.emptyParticipantHint
          }
          action={
            filter.page > 1 ? (
              <Button variant="outline" onClick={() => change({ page: filter.page - 1 })}>
                {t.previous}
              </Button>
            ) : searched ? (
              <Button
                variant="outline"
                onClick={() => {
                  setSearch("");
                  change({ q: "" });
                }}
              >
                {t.clearSearch}
              </Button>
            ) : canCreate ? (
              newMeeting
            ) : null
          }
        />
      ) : (
        data && (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  {[
                    t.meeting,
                    t.when,
                    t.organizer,
                    t.participants,
                    t.agenda,
                    t.decisions,
                    t.followUps,
                    t.actions,
                  ].map((label) => (
                    <TableHead key={label}>{label}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((meeting) => (
                  <TableRow key={meeting.id}>
                    <TableCell className="min-w-40 font-medium">
                      <Link
                        className="break-words underline-offset-4 hover:underline"
                        to={`${basePath}/${meeting.id}`}
                      >
                        {meeting.title}
                      </Link>
                      {meeting.status === "CLOSED" && (
                        <Badge variant="secondary" className="ml-2 align-middle">
                          {t.statusClosed}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <time dateTime={meeting.startsAt}>
                        {formatInstant(meeting.startsAt, locale)}
                      </time>
                      {meeting.durationMinutes !== null && (
                        <span className="block text-xs text-muted-foreground">
                          {fill(t.minutes, { minutes: meeting.durationMinutes })}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      {personName(t, meeting.organizer)}
                      {meeting.organizer.archived && (
                        <span className="block text-xs text-muted-foreground">{t.archived}</span>
                      )}
                    </TableCell>
                    <TableCell>{meeting.participantCount}</TableCell>
                    <TableCell>{agendaProgress(t, meeting)}</TableCell>
                    <TableCell>{meeting.decisionCount}</TableCell>
                    <TableCell>{meeting.actionCount}</TableCell>
                    <TableCell>
                      <CrudRowActions
                        primaryAction={{ label: t.open, href: `${basePath}/${meeting.id}` }}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4 text-sm">
              <span>
                {t.page} {data.page} {t.of} {pages} · {data.total}
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  disabled={data.page <= 1}
                  onClick={() => setFilter({ ...filter, page: filter.page - 1 })}
                >
                  {t.previous}
                </Button>
                <Button
                  variant="outline"
                  disabled={data.page >= pages}
                  onClick={() => setFilter({ ...filter, page: filter.page + 1 })}
                >
                  {t.next}
                </Button>
              </div>
            </div>
          </>
        )
      )}
    </CrudListPageLayout>
  );
}
