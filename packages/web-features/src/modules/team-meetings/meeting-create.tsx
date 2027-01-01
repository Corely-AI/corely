import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Button, LoadingSkeleton } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import type { CreateTeamMeeting, TeamMeetingPerson } from "@corely/contracts";
import type { TeamMeetingsClient } from "./team-meetings-client";
import {
  commandErrorKind,
  statusOf,
  teamMeetingsCopy,
  type TeamMeetingsErrorKind,
} from "./team-meetings-copy";
import {
  MeetingForm,
  afterMeetingFieldEdit,
  meetingFormValues,
  meetingPeople,
  type MeetingFormValues,
} from "./meeting-form";

interface CreateContext {
  canManage: boolean;
  canCreate: boolean;
  people: TeamMeetingPerson[];
}

/** Routed create page. A retry of the same input reuses its idempotency key. */
export function MeetingCreate({
  client,
  locale = "en",
  basePath = "/team-meetings",
}: {
  client: TeamMeetingsClient;
  locale?: string;
  basePath?: string;
}) {
  const t = teamMeetingsCopy(locale);
  const navigate = useNavigate();
  const [context, setContext] = useState<CreateContext>();
  const [values, setValues] = useState<MeetingFormValues>(meetingFormValues());
  const [loadError, setLoadError] = useState<"denied" | "error" | "">("");
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TeamMeetingsErrorKind | "">("");
  const keys = useRef(new Map<string, string>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError("");
    // The list answer says who the reader is and whether they may organize a meeting.
    void Promise.all([
      client.list({ q: "", when: "upcoming", page: 1, pageSize: 1 }, controller.signal),
      client.staffOptions(controller.signal),
    ])
      .then(([list, staff]) => {
        if (!controller.signal.aborted) {
          setContext({
            canManage: list.access.canManage,
            canCreate: list.access.canCreate,
            people: meetingPeople(staff.items),
          });
          setValues((current) =>
            current.organizerStaffId
              ? current
              : { ...current, organizerStaffId: list.viewerStaffId ?? "" }
          );
        }
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) {
          setContext(undefined);
          setLoadError([401, 403].includes(statusOf(failure)) ? "denied" : "error");
        }
      });
    return () => controller.abort();
  }, [client, revision]);

  async function create(fields: CreateTeamMeeting) {
    const signature = JSON.stringify(fields);
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    setBusy(true);
    setError("");
    try {
      const created = await client.create(fields, key);
      if (alive.current) {
        navigate(`${basePath}/${created.id}`);
      }
    } catch (failure: unknown) {
      if (alive.current) {
        const kind = commandErrorKind(failure);
        if (kind === "keyReused") {
          keys.current.delete(signature);
        }
        setError(kind);
        toast.error(t[kind]);
      }
    } finally {
      if (alive.current) {
        setBusy(false);
      }
    }
  }

  const denied = loadError === "denied" || error === "denied";
  return (
    <PageLayout aria-busy={busy}>
      <PageHeader
        title={t.newMeeting}
        subtitle={t.createIntro}
        back={{ to: basePath, label: t.back }}
      />
      {denied ? (
        <p role="alert">{t.denied}</p>
      ) : loadError ? (
        <div className="space-y-3" role="alert">
          <p>{t.error}</p>
          <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
            {t.retry}
          </Button>
        </div>
      ) : !context ? (
        <LoadingSkeleton variant="form" label={t.loading} />
      ) : !context.canCreate ? (
        <p role="alert">{t.noStaffProfile}</p>
      ) : (
        <MeetingForm
          t={t}
          values={values}
          onChange={(next) => {
            setError(afterMeetingFieldEdit);
            setValues(next);
          }}
          people={context.people}
          canChooseOrganizer={context.canManage}
          busy={busy}
          error={error}
          submitLabel={t.create}
          onSubmit={(fields) => void create(fields)}
          onCancel={() => navigate(basePath)}
        />
      )}
    </PageLayout>
  );
}
