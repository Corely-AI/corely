import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { UsersRound, Plus, ChevronDown, Pencil } from "lucide-react";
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
  EmptyState,
  Input,
  Label,
  Textarea,
} from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import type { HiringCandidate, HiringOpening } from "@corely/contracts";
import { field, memberName, useHiring, useHiringCommand } from "./hiring-context";
import { OpeningStatus } from "./openings";
import { CandidateStatus, CandidateProgress } from "./candidate-progress";
import { CandidateRetention } from "./candidate-retention";
import { CandidateFiles } from "./candidate-files";

export function OpeningDetail({ opening }: { opening: HiringOpening }) {
  const { register, t } = useHiring();
  const candidates = register.candidates.filter((c) => c.openingId === opening.id);
  const add =
    register.canManage && opening.status === "open" ? (
      <DialogTrigger asChild>
        <Button>
          <Plus className="mr-2 size-4" aria-hidden />
          {t.addCandidate}
        </Button>
      </DialogTrigger>
    ) : null;
  return (
    <AddCandidate opening={opening} enabled={Boolean(add)}>
      <PageLayout>
        <PageHeader
          title={opening.title}
          back={{ label: t.title, to: "/hiring" }}
          actions={
            <>
              {register.canManage && opening.status !== "archived" && (
                <Button variant="outline" asChild>
                  <Link to={"/hiring/" + encodeURIComponent(opening.id) + "/edit"}>
                    <Pencil className="mr-2 size-4" aria-hidden />
                    {t.edit}
                  </Link>
                </Button>
              )}
              {candidates.length > 0 && add}
            </>
          }
        />
        <dl className="grid gap-4 rounded-lg border bg-card p-5 sm:grid-cols-3">
          <div>
            <dt className="text-sm text-muted-foreground">{t.status}</dt>
            <dd className="mt-1">
              <OpeningStatus status={opening.status} />
            </dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">{t.owner}</dt>
            <dd className="mt-1 break-words">{memberName(register, opening.ownerId, t)}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">{t.manager}</dt>
            <dd className="mt-1 break-words">{memberName(register, opening.managerId, t)}</dd>
          </div>
        </dl>
        <section aria-labelledby="candidate-heading" className="space-y-3">
          <h2 className="text-lg font-semibold" id="candidate-heading">
            {t.candidates} <span className="ml-1 text-muted-foreground">{candidates.length}</span>
          </h2>
          {!candidates.length ? (
            <EmptyState
              className="rounded-lg border bg-card"
              icon={UsersRound}
              title={t.none}
              description={add ? t.noneHint : undefined}
              action={add}
            />
          ) : (
            <div className="divide-y rounded-lg border bg-card shadow-sm">
              {candidates.map((candidate) => (
                <CandidateRow key={candidate.id} candidate={candidate} opening={opening} />
              ))}
            </div>
          )}
        </section>
      </PageLayout>
    </AddCandidate>
  );
}
function CandidateRow({
  candidate,
  opening,
}: {
  candidate: HiringCandidate;
  opening: HiringOpening;
}) {
  const { t, register } = useHiring();
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center gap-3 p-4 hover:bg-muted/50">
        <div className="min-w-0 flex-1 break-words">
          <span className="block font-medium">{candidate.name}</span>
          <span className="text-sm text-muted-foreground">{candidate.email}</span>
        </div>
        <CandidateStatus candidate={candidate} />
        <ChevronDown className="size-4 shrink-0 group-open:rotate-180" aria-hidden />
      </summary>
      <div className="space-y-5 px-4 pb-5 text-sm">
        <dl className="grid gap-4 sm:grid-cols-2">
          {(["phone", "source", "notes"] as const).map(
            (key) =>
              candidate[key] && (
                <div key={key} className={key === "notes" ? "sm:col-span-2" : ""}>
                  <dt className="text-muted-foreground">{t[key]}</dt>
                  <dd className="whitespace-pre-wrap break-words">{candidate[key]}</dd>
                </div>
              )
          )}
        </dl>
        <CandidateProgress key={candidate.version} candidate={candidate} opening={opening} />
        <CandidateRetention
          key={"retention-" + candidate.version}
          candidate={candidate}
          opening={opening}
        />
        <CandidateFiles
          candidate={candidate}
          canUpload={!candidate.decision && register.canManage && opening.status === "open"}
        />
      </div>
    </details>
  );
}
function AddCandidate({
  opening,
  children,
  enabled,
}: {
  opening: HiringOpening;
  children: ReactNode;
  enabled: boolean;
}) {
  const { t } = useHiring();
  const [open, setOpen] = useState(false);
  const { busy, submit, feedback, reset, discard } = useHiringCommand();
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const result = await submit({
      type: "addCandidate",
      openingId: opening.id,
      name: field(form, "name"),
      email: field(form, "email"),
      phone: field(form, "phone"),
      source: field(form, "source"),
      notes: field(form, "notes"),
    });
    if (result) {
      setOpen(false);
    }
  }
  return (
    <Dialog
      open={enabled && open}
      onOpenChange={(value) => {
        if (!busy) {
          setOpen(value);
          if (value) {
            reset();
          } else {
            discard();
          }
        }
      }}
    >
      {children}
      <DialogContent closeLabel={t.cancel}>
        <DialogHeader>
          <DialogTitle>{t.addCandidate}</DialogTitle>
          <DialogDescription className="break-words">{opening.title}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} onChange={reset} autoComplete="off">
          <fieldset disabled={busy} className="grid min-w-0 gap-4">
            {(["name", "email", "phone", "source"] as const).map((key) => (
              <div key={key} className="grid gap-2">
                <Label htmlFor={"candidate-" + key}>{t[key]}</Label>
                <Input
                  id={"candidate-" + key}
                  name={key}
                  type={key === "email" ? "email" : key === "phone" ? "tel" : "text"}
                  required={key === "name" || key === "email"}
                  maxLength={key === "email" ? 254 : key === "phone" ? 48 : 160}
                />
              </div>
            ))}
            <div className="grid gap-2">
              <Label htmlFor="candidate-notes">{t.notes}</Label>
              <Textarea id="candidate-notes" name="notes" maxLength={4000} />
            </div>
            {feedback}
            <DialogFooter className="gap-2">
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  {t.cancel}
                </Button>
              </DialogClose>
              <Button type="submit">{busy ? t.saving : t.saveCandidate}</Button>
            </DialogFooter>
          </fieldset>
        </form>
      </DialogContent>
    </Dialog>
  );
}
