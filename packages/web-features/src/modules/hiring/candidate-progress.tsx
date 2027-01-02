import { useState, type FormEvent } from "react";
import { ArrowRight, CalendarPlus } from "lucide-react";
import {
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Input,
  Label,
} from "@corely/ui";
import { hiringStages, type HiringCandidate, type HiringOpening } from "@corely/contracts";
import { field, memberName, selectClass, useHiring, useHiringCommand } from "./hiring-context";

type Props = { candidate: HiringCandidate; opening: HiringOpening };
export function CandidateStatus({ candidate }: { candidate: HiringCandidate }) {
  const { t } = useHiring();
  const status = candidate.decision?.outcome ?? candidate.stage;
  return (
    <Badge variant={candidate.decision ? "outline" : "secondary"} className="shrink-0">
      {t[status]}
    </Badge>
  );
}
export function CandidateProgress({ candidate, opening }: Props) {
  const { register, t, locale } = useHiring();
  const { submit, feedback, busy } = useHiringCommand();
  const { stage, decision, interviews, history, id, version } = candidate;
  const next = hiringStages[hiringStages.indexOf(stage) + 1];
  const canAct = register.canManage && !decision && opening.status === "open";
  const time = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  return (
    <>
      {canAct && (
        <div className="space-y-2 border-t pt-4">
          <div className="flex flex-wrap gap-2">
            {next && next !== "applied" && (
              <Button
                disabled={busy}
                onClick={() => void submit({ type: "move", id, version, stage: next })}
              >
                {busy ? t.saving : t.move + " " + t[next]}
                <ArrowRight className="ml-2 size-4" aria-hidden />
              </Button>
            )}
            <ProcessDialog mode="schedule" candidate={candidate} disabled={busy} />
            <ProcessDialog mode="decide" candidate={candidate} disabled={busy} />
          </div>
          {feedback}
        </div>
      )}
      {interviews.length > 0 && (
        <section className="space-y-2">
          <h3 className="font-medium">{t.interviews}</h3>
          <ul className="grid gap-2 lg:grid-cols-2">
            {interviews.map((item) => (
              <li className="min-w-0 break-words rounded-md bg-muted/50 p-3" key={item.id}>
                <time className="font-medium" dateTime={item.at}>
                  {time.format(new Date(item.at))}
                </time>
                <p className="mt-1">{item.location}</p>
                <p className="text-muted-foreground">
                  {item.interviewerIds.map((person) => memberName(register, person, t)).join(", ")}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
      {(history.length > 0 || decision) && (
        <section className="space-y-2">
          <h3 className="font-medium">{t.history}</h3>
          <ol className="space-y-2 border-l pl-3">
            {[...history, ...(decision ? [{ ...decision, stage: decision.outcome }] : [])].map(
              (item) => (
                <li key={item.stage} className="flex flex-wrap gap-x-3 break-words">
                  <span className="font-medium">{t[item.stage]}</span>
                  <span>{item.actorName}</span>
                  <time dateTime={item.at} className="text-muted-foreground">
                    {time.format(new Date(item.at))}
                  </time>
                </li>
              )
            )}
          </ol>
        </section>
      )}
    </>
  );
}
function ProcessDialog({
  mode,
  candidate,
  disabled,
}: {
  mode: "decide" | "schedule";
  candidate: HiringCandidate;
  disabled: boolean;
}) {
  const { register, t } = useHiring();
  const [open, setOpen] = useState(false);
  const [issue, setIssue] = useState("");
  const { submit, busy, reset, feedback } = useHiringCommand();
  const schedule = mode === "schedule";
  const { id, version } = candidate;
  const title = schedule ? t.schedule : t.decision;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setIssue("");
    if (schedule) {
      const value = field(data, "at");
      const date = new Date(value);
      if (
        !Number.isFinite(date.getTime()) ||
        date.getTime() <= Date.now() ||
        date.getHours() !== Number(value.slice(11, 13))
      ) {
        setIssue(t.future);
        return;
      }
      const interviewerIds = data.getAll("interviewers").map(String);
      if (!interviewerIds.length) {
        setIssue(t.selectInterviewer);
        return;
      }
      if (
        await submit({
          type: "schedule",
          id,
          version,
          at: date.toISOString(),
          interviewerIds,
          location: field(data, "location"),
        })
      ) {
        setOpen(false);
      }
    } else {
      const outcome = field(data, "outcome");
      if (outcome !== "hired" && outcome !== "rejected" && outcome !== "withdrawn") {
        return;
      }
      if (await submit({ type: "decide", id, version, outcome })) {
        setOpen(false);
      }
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!busy) {
          setIssue("");
          reset();
          setOpen(value);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button disabled={disabled} variant="outline">
          {schedule && <CalendarPlus className="mr-2 size-4" aria-hidden />}
          {title}
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel={t.cancel}>
        <DialogHeader>
          <DialogTitle className="break-words pr-8">
            {title} · {candidate.name}
          </DialogTitle>
          <DialogDescription>{schedule ? t.logistics : t.decisionHint}</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={save}
          autoComplete="off"
          onChange={() => {
            setIssue("");
            reset();
          }}
        >
          <fieldset disabled={busy} className="grid min-w-0 gap-4">
            {schedule ? (
              <>
                <div className="grid gap-2">
                  <Label htmlFor="hiring-at">{t.at}</Label>
                  <Input
                    required
                    type="datetime-local"
                    id="hiring-at"
                    name="at"
                    aria-describedby="hiring-zone"
                  />
                  <span className="text-sm text-muted-foreground" id="hiring-zone">
                    {Intl.DateTimeFormat().resolvedOptions().timeZone}
                  </span>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="hiring-location">{t.location}</Label>
                  <Input id="hiring-location" name="location" required maxLength={500} />
                </div>
                <fieldset>
                  <legend className="text-sm font-medium">{t.interviewers}</legend>
                  <div className="mt-2 max-h-48 divide-y overflow-auto rounded-md border">
                    {register.members.map((member) => (
                      <label
                        key={member.id}
                        className="flex min-h-11 cursor-pointer items-center gap-3 px-3 text-sm hover:bg-muted"
                      >
                        <input
                          type="checkbox"
                          name="interviewers"
                          value={member.id}
                          className="size-4 shrink-0"
                        />
                        <span className="min-w-0 break-words">{member.name}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              </>
            ) : (
              <div className="grid gap-2">
                <Label htmlFor="hiring-outcome">{t.outcome}</Label>
                <select
                  id="hiring-outcome"
                  name="outcome"
                  className={selectClass}
                  required
                  defaultValue=""
                >
                  <option value="">{t.chooseOutcome}</option>
                  {(["hired", "rejected", "withdrawn"] as const).map((value) => (
                    <option key={value} value={value}>
                      {t[value]}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {issue && (
              <p role="alert" className="text-sm text-red-700 dark:text-red-300">
                {issue}
              </p>
            )}
            {feedback}
            <DialogFooter className="gap-2">
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  {t.cancel}
                </Button>
              </DialogClose>
              <Button type="submit">
                {busy ? t.saving : schedule ? t.saveInterview : t.confirmDecision}
              </Button>
            </DialogFooter>
          </fieldset>
        </form>
      </DialogContent>
    </Dialog>
  );
}
