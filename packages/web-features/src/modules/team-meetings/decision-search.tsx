import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Search } from "lucide-react";
import { toast } from "sonner";
import { Badge, Button, EmptyState, Input, Label, LoadingSkeleton } from "@corely/ui";
import { CrudListPageLayout, PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import {
  TEAM_MEETINGS_LIMITS,
  type MeetingDecisionHit,
  type MeetingDecisionSearch,
  type TeamMeetingStaffOptions,
} from "@corely/contracts";
import type { TeamMeetingsClient } from "./team-meetings-client";
import { excerpt, fill, formatInstant, statusOf, teamMeetingsCopy } from "./team-meetings-copy";
import { personName } from "./meeting-form";

const selectClass = "h-10 w-full rounded-md border bg-background px-3";

/** What the person entered; days are `YYYY-MM-DD` as a date field gives them. */
interface Criteria {
  q: string;
  from: string;
  to: string;
  participantStaffId: string;
}
const noCriteria: Criteria = { q: "", from: "", to: "", participantStaffId: "" };

/** Midnight in the browser's timezone at the start of a day, `offset` days later. */
function localDay(value: string, offset = 0): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return null;
  }
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(year, month - 1, day);
  // A day that does not exist, such as 31 February, rolls over into another month.
  if (date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }
  date.setDate(day + offset);
  return date;
}

/**
 * The instants the API filters the start of a meeting by, for a range of whole days in the
 * browser's timezone. The API takes `from` inclusive and `to` exclusive, so the last day the
 * person chose is covered by sending the start of the day after it. `null` when a day is
 * incomplete or the first day is after the last.
 */
export function decisionDayRange(
  fromDay: string,
  toDay: string
): { from?: string; to?: string } | null {
  const from = fromDay ? localDay(fromDay) : undefined;
  const to = toDay ? localDay(toDay, 1) : undefined;
  if (from === null || to === null || (from && to && from >= to)) {
    return null;
  }
  return {
    ...(from ? { from: from.toISOString() } : {}),
    ...(to ? { to: to.toISOString() } : {}),
  };
}

/**
 * Past decisions of the meetings the reader may open, found by text, by the day of the meeting
 * and by participant. A correction and the entry it corrects are separate entries that name
 * each other, so nobody relies on a text that was corrected. The page shows what is recorded
 * and counts nothing per person.
 */
export function DecisionSearch({
  client,
  locale = "en",
  basePath = "/team-meetings",
}: {
  client: TeamMeetingsClient;
  locale?: string;
  basePath?: string;
}) {
  const t = teamMeetingsCopy(locale);
  const [form, setForm] = useState<Criteria>(noCriteria);
  const [applied, setApplied] = useState<Criteria & { page: number }>({ ...noCriteria, page: 1 });
  const [invalidRange, setInvalidRange] = useState(false);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<MeetingDecisionSearch>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<"denied" | "error" | "">("");
  const [staff, setStaff] = useState<TeamMeetingStaffOptions["items"]>([]);

  useEffect(() => {
    const controller = new AbortController();
    void client
      .staffOptions(controller.signal)
      .then((result) => !controller.signal.aborted && setStaff(result.items))
      // Without the staff list the other filters still work.
      .catch(() => undefined);
    return () => controller.abort();
  }, [client]);

  useEffect(() => {
    const controller = new AbortController();
    const range = decisionDayRange(applied.from, applied.to) ?? {};
    setLoading(true);
    setLoadError("");
    void client
      .searchDecisions(
        {
          q: applied.q,
          ...range,
          ...(applied.participantStaffId ? { participantStaffId: applied.participantStaffId } : {}),
          page: applied.page,
        },
        controller.signal
      )
      .then((result) => !controller.signal.aborted && setData(result))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setData(undefined);
          const denied = [401, 403].includes(statusOf(error));
          setLoadError(denied ? "denied" : "error");
          toast.error(denied ? t.denied : t.decisionsError);
        }
      })
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [client, applied, revision, t]);

  function edit(patch: Partial<Criteria>) {
    setInvalidRange(false);
    setForm((current) => ({ ...current, ...patch }));
  }

  function search(event: FormEvent) {
    event.preventDefault();
    const valid = decisionDayRange(form.from, form.to) !== null;
    setInvalidRange(!valid);
    if (valid) {
      setApplied({ ...form, q: form.q.trim(), page: 1 });
    }
  }

  function clear() {
    setInvalidRange(false);
    setForm(noCriteria);
    setApplied({ ...noCriteria, page: 1 });
  }

  if (loadError === "denied") {
    return (
      <PageLayout>
        <PageHeader title={t.findDecision} back={{ to: basePath, label: t.back }} />
        <p role="alert">{t.denied}</p>
      </PageLayout>
    );
  }

  const filtered = Boolean(applied.q || applied.from || applied.to || applied.participantStaffId);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const byId = new Map(data?.items.map((hit) => [hit.decisionId, hit]));
  const show = (decisionId: string) =>
    document.getElementById(`decision-hit-${decisionId}`)?.focus();

  /** The other entry of a correction: its text when it is on this page, otherwise a pointer. */
  const pointer = (otherId: string, label: string, elsewhere: string) => {
    const other = byId.get(otherId);
    return other ? (
      <p className="break-words text-sm">
        {label}{" "}
        <Button
          type="button"
          variant="link"
          className="h-auto whitespace-normal break-words p-0 text-left"
          onClick={() => show(other.decisionId)}
        >
          {excerpt(other.text)}
        </Button>
      </p>
    ) : (
      <p className="text-sm">{elsewhere}</p>
    );
  };

  const recorded = (hit: MeetingDecisionHit) => {
    const name = hit.recordedBy
      ? personName(t, hit.recordedBy) + (hit.recordedBy.archived ? ` (${t.archived})` : "")
      : "";
    return hit.correctsDecisionId
      ? name
        ? fill(t.correctionBy, { name })
        : t.correctionByManager
      : name
        ? fill(t.recordedBy, { name })
        : t.recordedByManager;
  };

  return (
    <CrudListPageLayout
      title={t.findDecision}
      subtitle={t.decisionSearchIntro}
      primaryAction={
        <Button asChild variant="outline">
          <Link to={basePath}>{t.back}</Link>
        </Button>
      }
      toolbar={
        <form
          className="grid w-full gap-3 lg:grid-cols-2"
          role="search"
          aria-label={t.findDecision}
          onSubmit={search}
          noValidate
        >
          <div className="grid min-w-0 content-start gap-1 lg:col-span-2">
            <Label htmlFor="decision-search-text">{t.decisionSearchText}</Label>
            <Input
              id="decision-search-text"
              type="search"
              maxLength={TEAM_MEETINGS_LIMITS.searchMax}
              placeholder={t.decisionSearchPlaceholder}
              value={form.q}
              onChange={(event) => edit({ q: event.target.value })}
            />
          </div>
          <div className="grid min-w-0 content-start gap-1">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid min-w-0 gap-1">
                <Label htmlFor="decision-search-from">{t.decisionFrom}</Label>
                <Input
                  id="decision-search-from"
                  type="date"
                  aria-describedby="decision-search-range-hint"
                  value={form.from}
                  onChange={(event) => edit({ from: event.target.value })}
                />
              </div>
              <div className="grid min-w-0 gap-1">
                <Label htmlFor="decision-search-to">{t.decisionTo}</Label>
                <Input
                  id="decision-search-to"
                  type="date"
                  aria-describedby="decision-search-range-hint"
                  value={form.to}
                  onChange={(event) => edit({ to: event.target.value })}
                />
              </div>
            </div>
            <p id="decision-search-range-hint" className="text-xs text-muted-foreground">
              {t.decisionRangeHint}
            </p>
          </div>
          <div className="grid min-w-0 content-start gap-1">
            <Label htmlFor="decision-search-participant">{t.decisionParticipant}</Label>
            <select
              id="decision-search-participant"
              className={selectClass}
              aria-describedby="decision-search-participant-hint"
              value={form.participantStaffId}
              onChange={(event) => edit({ participantStaffId: event.target.value })}
            >
              <option value="">{t.decisionAnyParticipant}</option>
              {staff.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.displayName || t.unknownPerson}
                </option>
              ))}
            </select>
            <p id="decision-search-participant-hint" className="text-xs text-muted-foreground">
              {t.decisionParticipantHint}
            </p>
          </div>
          {invalidRange && (
            <p role="alert" className="text-sm text-destructive lg:col-span-2">
              {t.invalidDecisionRange}
            </p>
          )}
          <div className="flex flex-wrap gap-2 lg:col-span-2">
            <Button type="submit">{t.search}</Button>
            {filtered && (
              <Button type="button" variant="outline" onClick={clear}>
                {t.clearFilters}
              </Button>
            )}
          </div>
        </form>
      }
    >
      {loading ? (
        <LoadingSkeleton variant="list" label={t.decisionsLoading} />
      ) : loadError ? (
        <div className="space-y-3 p-6" role="alert">
          <p>{t.decisionsError}</p>
          <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
            {t.retry}
          </Button>
        </div>
      ) : data?.items.length === 0 ? (
        <EmptyState
          icon={Search}
          title={filtered ? t.decisionsEmptySearch : t.decisionsEmpty}
          description={filtered ? t.decisionsEmptySearchHint : t.decisionsEmptyHint}
          action={
            applied.page > 1 ? (
              <Button
                variant="outline"
                onClick={() => setApplied({ ...applied, page: applied.page - 1 })}
              >
                {t.previous}
              </Button>
            ) : filtered ? (
              <Button variant="outline" onClick={clear}>
                {t.clearFilters}
              </Button>
            ) : null
          }
        />
      ) : (
        data && (
          <>
            <ul aria-label={t.decisions} className="divide-y">
              {data.items.map((hit) => (
                <li
                  key={hit.decisionId}
                  id={`decision-hit-${hit.decisionId}`}
                  tabIndex={-1}
                  className="space-y-2 p-4 focus:bg-muted/40"
                >
                  {(hit.correctedByDecisionId || hit.correctsDecisionId) && (
                    <div className="flex flex-wrap gap-1">
                      {hit.correctsDecisionId && <Badge variant="outline">{t.correction}</Badge>}
                      {hit.correctedByDecisionId && (
                        <Badge variant="secondary">{t.corrected}</Badge>
                      )}
                    </div>
                  )}
                  {/* A corrected entry stays readable as it was written; it is marked, not struck out. */}
                  <p
                    className={`whitespace-pre-wrap break-words ${
                      hit.correctedByDecisionId ? "text-muted-foreground" : ""
                    }`}
                  >
                    {hit.text}
                  </p>
                  {hit.correctedByDecisionId &&
                    pointer(
                      hit.correctedByDecisionId,
                      t.decisionCorrectedBy,
                      t.decisionCorrectedElsewhere
                    )}
                  {hit.correctsDecisionId &&
                    pointer(
                      hit.correctsDecisionId,
                      t.decisionCorrects,
                      t.decisionCorrectsElsewhere
                    )}
                  <p className="break-words text-sm">
                    <span className="sr-only">{t.meeting}: </span>
                    <Link
                      className="font-medium text-primary underline"
                      to={`${basePath}/${hit.meetingId}`}
                    >
                      {hit.meetingTitle}
                    </Link>
                    {" · "}
                    <time dateTime={hit.meetingStartsAt}>
                      {formatInstant(hit.meetingStartsAt, locale)}
                    </time>
                    {hit.agendaItemTitle &&
                      ` · ${fill(t.fromItem, { title: hit.agendaItemTitle })}`}
                  </p>
                  <p className="break-words text-xs text-muted-foreground">
                    {recorded(hit)}
                    {" · "}
                    <time dateTime={hit.recordedAt}>{formatInstant(hit.recordedAt, locale)}</time>
                  </p>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4 text-sm">
              <span>
                {t.page} {data.page} {t.of} {pages} ·{" "}
                {fill(t.decisionsFound, { count: data.total })}
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  disabled={data.page <= 1}
                  onClick={() => setApplied({ ...applied, page: applied.page - 1 })}
                >
                  {t.previous}
                </Button>
                <Button
                  variant="outline"
                  disabled={data.page >= pages}
                  onClick={() => setApplied({ ...applied, page: applied.page + 1 })}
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
