import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@corely/ui";
import type { MeetingPreviousActions as PreviousActions } from "@corely/contracts";
import type { TeamMeetingsClient } from "./team-meetings-client";
import { fill, formatInstant, type TeamMeetingsCopy } from "./team-meetings-copy";
import { FollowUpTask } from "./meeting-follow-ups";

/**
 * The follow-up of the meeting this one continues that is still open in Tasks. It is read from
 * the earlier meeting and from Tasks each time and is not copied to this meeting. Someone who
 * did not attend the earlier meeting gets an empty answer, and then nothing is shown. A failed
 * request leaves the rest of the meeting as it is.
 */
export function MeetingPreviousActions({
  t,
  locale,
  client,
  meetingId,
  basePath,
}: {
  t: TeamMeetingsCopy;
  locale: string;
  client: TeamMeetingsClient;
  meetingId: string;
  basePath: string;
}) {
  const [data, setData] = useState<PreviousActions>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    void client
      .previousActions(meetingId, controller.signal)
      .then((result) => !controller.signal.aborted && setData(result))
      .catch(() => !controller.signal.aborted && setFailed(true));
    return () => controller.abort();
  }, [client, meetingId, revision]);

  const previous = data?.previous;
  const tasks = (data?.items ?? []).flatMap((action) =>
    action.task.availability === "available" ? [{ id: action.id, task: action.task }] : []
  );
  const hidden = data?.unavailableCount ?? 0;
  if (!failed && (!previous || (tasks.length === 0 && hidden === 0))) {
    return null;
  }
  return (
    <section aria-labelledby="meeting-previous-actions" className="max-w-3xl space-y-3">
      <h2 id="meeting-previous-actions" className="text-lg font-semibold">
        {t.previousActionsTitle}
      </h2>
      {failed || !previous ? (
        <div role="status" className="space-y-2 text-sm text-muted-foreground">
          <p>{t.previousActionsFailed}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setRevision((value) => value + 1)}
          >
            {t.retry}
          </Button>
        </div>
      ) : (
        <>
          <p className="break-words text-sm text-muted-foreground">
            {fill(t.previousActionsIntro, {
              title: previous.title,
              date: formatInstant(previous.startsAt, locale),
            })}{" "}
            <Link className="text-primary underline" to={`${basePath}/${previous.meetingId}`}>
              {t.previousMeeting}
            </Link>
          </p>
          {tasks.length > 0 && (
            <ul className="space-y-3">
              {tasks.map(({ id, task }) => (
                <li key={id} className="space-y-1 rounded-lg border p-4">
                  <FollowUpTask t={t} locale={locale} task={task} />
                </li>
              ))}
            </ul>
          )}
          {hidden > 0 && (
            <p className="text-sm text-muted-foreground">
              {fill(t.previousActionsHidden, { count: hidden })}
            </p>
          )}
        </>
      )}
    </section>
  );
}
