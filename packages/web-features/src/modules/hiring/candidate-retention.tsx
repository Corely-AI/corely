import { useState, useRef, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { CalendarClock, UserPlus } from "lucide-react";
import {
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
import { ConfirmDeleteDialog } from "@corely/web-shared/shared/crud";
import type { HiringCandidate, HiringOpening } from "@corely/contracts";
import { field, useHiring, useHiringCommand } from "./hiring-context";

export function RetentionSettings() {
  const { register, t } = useHiring();
  const [open, setOpen] = useState(false);
  const { busy, submit, feedback, reset } = useHiringCommand();
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const days = Number(field(new FormData(event.currentTarget), "days"));
    if (await submit({ type: "setRetention", days })) {
      setOpen(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!busy) {
          setOpen(value);
          reset();
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <CalendarClock className="mr-2 size-4" aria-hidden />
          {t.retention}
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel={t.cancel}>
        <DialogHeader>
          <DialogTitle>{t.retention}</DialogTitle>
          <DialogDescription>{t.retentionHint}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save}>
          <fieldset disabled={busy} className="grid min-w-0 gap-4">
            <div className="grid gap-2">
              <Label htmlFor="retention-days">{t.days}</Label>
              <Input
                id="retention-days"
                name="days"
                type="number"
                min={1}
                max={3650}
                step={1}
                required
                defaultValue={register.retentionDays}
              />
            </div>
            {feedback}
            <DialogFooter className="gap-2">
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  {t.cancel}
                </Button>
              </DialogClose>
              <Button type="submit">{busy ? t.saving : t.save}</Button>
            </DialogFooter>
          </fieldset>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type Props = { candidate: HiringCandidate; opening: HiringOpening };
export function CandidateRetention({ candidate, opening }: Props) {
  const { register, t, locale } = useHiring();
  const [open, setOpen] = useState(false);
  const { busy, submit, feedback, reset } = useHiringCommand();
  const deleting = useRef(false);
  if (!register.canManage) {
    return null;
  }
  async function erase() {
    deleting.current = true;
    try {
      await submit({
        type: "erase",
        id: candidate.id,
        version: candidate.version,
        confirmed: true,
      });
    } finally {
      deleting.current = false;
      setOpen(false);
    }
  }
  return (
    <div className="space-y-3 border-t pt-4">
      {candidate.retentionAt && (
        <p className="text-sm text-muted-foreground">
          {t.retentionDate} ·{" "}
          <time dateTime={candidate.retentionAt}>
            {new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
              new Date(candidate.retentionAt)
            )}
          </time>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {register.canHandoff &&
          (candidate.staffId ? (
            <Button variant="outline" asChild>
              <Link to={"/people/staff/" + encodeURIComponent(candidate.staffId)}>{t.staff}</Link>
            </Button>
          ) : (
            candidate.decision?.outcome === "hired" && (
              <StaffHandoff candidate={candidate} opening={opening} />
            )
          ))}
        <ConfirmDeleteDialog
          title={t.erase + " · " + candidate.name}
          description={t.eraseHint}
          cancelLabel={t.cancel}
          confirmLabel={t.eraseConfirm}
          trigger={
            <Button variant="ghost" className="text-red-700 dark:text-red-300">
              {t.erase}
            </Button>
          }
          isLoading={busy}
          open={open}
          onOpenChange={(value) => {
            if (!deleting.current) {
              setOpen(value);
              reset();
            }
          }}
          onConfirm={erase}
        />
      </div>
      {feedback}
    </div>
  );
}

function StaffHandoff({ candidate, opening }: Props) {
  const { t } = useHiring();
  const [open, setOpen] = useState(false);
  const { busy, submit, feedback, reset } = useHiringCommand();
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (
      await submit({
        type: "handoff",
        id: candidate.id,
        version: candidate.version,
        confirmed: true,
        displayName: field(form, "displayName"),
        jobTitle: field(form, "jobTitle"),
      })
    ) {
      setOpen(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!busy) {
          setOpen(value);
          reset();
        }
      }}
    >
      <DialogTrigger asChild>
        <Button>
          <UserPlus className="mr-2 size-4" aria-hidden />
          {t.handoff}
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel={t.cancel}>
        <DialogHeader>
          <DialogTitle>{t.handoff}</DialogTitle>
          <DialogDescription>{t.handoffHint}</DialogDescription>
        </DialogHeader>
        <form onSubmit={create} autoComplete="off">
          <fieldset disabled={busy} className="grid min-w-0 gap-4">
            <div className="grid gap-2">
              <Label htmlFor="staff-name">{t.displayName}</Label>
              <Input
                id="staff-name"
                name="displayName"
                required
                maxLength={160}
                defaultValue={candidate.name}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="staff-role">{t.job}</Label>
              <Input
                id="staff-role"
                name="jobTitle"
                required
                maxLength={160}
                defaultValue={opening.title}
              />
            </div>
            {feedback}
            <DialogFooter className="gap-2">
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  {t.cancel}
                </Button>
              </DialogClose>
              <Button type="submit">{busy ? t.saving : t.confirmHandoff}</Button>
            </DialogFooter>
          </fieldset>
        </form>
      </DialogContent>
    </Dialog>
  );
}
