import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { BriefcaseBusiness, Plus } from "lucide-react";
import {
  Badge,
  Button,
  EmptyState,
  Input,
  Label,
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
import { RetentionSettings } from "./candidate-retention";
import type { HiringOpening } from "@corely/contracts";
import { field, memberName, selectClass, useHiring, useHiringCommand } from "./hiring-context";

export function OpeningStatus({ status }: { status: HiringOpening["status"] }) {
  const { t } = useHiring();
  return (
    <Badge variant={status === "open" ? "default" : status === "closed" ? "secondary" : "outline"}>
      {t[status]}
    </Badge>
  );
}
export function OpeningList() {
  const { register, t, locale } = useHiring();
  const [filter, setFilter] = useState("");
  const [status, setStatus] = useState("");
  const openings = register.openings.filter(
    (o) =>
      (!status || status === o.status) &&
      o.title.toLocaleLowerCase(locale).includes(filter.trim().toLocaleLowerCase(locale))
  );
  const counts = new Map<string, number>();
  for (const candidate of register.candidates) {
    counts.set(candidate.openingId, (counts.get(candidate.openingId) ?? 0) + 1);
  }
  const empty = !register.openings.length;
  const create = register.canManage ? (
    <Button asChild>
      <Link to="/hiring/new">
        <Plus className="mr-2 size-4" aria-hidden />
        {t.add}
      </Link>
    </Button>
  ) : null;
  return (
    <CrudListPageLayout
      title={t.title}
      subtitle={register.canManage ? t.intro : t.assignedOnly}
      primaryAction={
        register.canManage && (
          <div className="flex flex-wrap gap-2">
            <RetentionSettings />
            {!empty && create}
          </div>
        )
      }
      toolbar={
        !empty && (
          <>
            <Input
              type="search"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder={t.filter}
              aria-label={t.filter}
              className="sm:max-w-sm"
            />
            <select
              aria-label={t.status}
              className={selectClass + " sm:w-auto"}
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              <option value="">{t.all}</option>
              <StatusOptions />
            </select>
          </>
        )
      }
    >
      {empty ? (
        <EmptyState
          icon={BriefcaseBusiness}
          title={t.empty}
          description={register.canManage ? t.emptyHint : t.assignedOnly}
          action={create}
        />
      ) : !openings.length ? (
        <EmptyState
          icon={BriefcaseBusiness}
          title={t.noMatch}
          action={
            <Button
              variant="outline"
              onClick={() => {
                setStatus("");
                setFilter("");
              }}
            >
              {t.reset}
            </Button>
          }
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t.job}</TableHead>
              <TableHead className="hidden md:table-cell">{t.owner}</TableHead>
              <TableHead className="hidden md:table-cell">{t.manager}</TableHead>
              <TableHead>{t.status}</TableHead>
              <TableHead className="text-right">{t.candidates}</TableHead>
              <TableHead className="hidden sm:table-cell">
                <span className="sr-only">{t.view}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {openings.map((o) => {
              const href = "/hiring/" + encodeURIComponent(o.id);
              return (
                <TableRow key={o.id}>
                  <TableCell className="max-w-xs break-words font-medium">
                    <Link className="block py-2 hover:underline" to={href}>
                      {o.title}
                    </Link>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    {memberName(register, o.ownerId, t)}
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    {memberName(register, o.managerId, t)}
                  </TableCell>
                  <TableCell>
                    <OpeningStatus status={o.status} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{counts.get(o.id) ?? 0}</TableCell>
                  <TableCell className="hidden sm:table-cell">
                    <CrudRowActions primaryAction={{ label: t.view, href }} />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </CrudListPageLayout>
  );
}
function StatusOptions({ closed = false }: { closed?: boolean }) {
  const { t } = useHiring();
  return (
    <>
      {(["open", "closed", "archived"] as const)
        .filter((s) => !closed || s !== "open")
        .map((s) => (
          <option key={s} value={s}>
            {t[s]}
          </option>
        ))}
    </>
  );
}

export function OpeningForm({ opening: latest }: { opening?: HiringOpening }) {
  const [opening, setOpening] = useState(latest);
  const { register, t } = useHiring();
  const { submit, busy, feedback, reset } = useHiringCommand();
  const changed = opening?.version !== latest?.version;
  const navigate = useNavigate();
  const back = opening ? "/hiring/" + encodeURIComponent(opening.id) : "/hiring";
  if (opening?.status === "archived") {
    return (
      <PageLayout>
        <PageHeader title={t.edit} back={{ label: t.cancel, to: back }} />
        <p role="alert">{t.missing}</p>
      </PageLayout>
    );
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const fields = {
      title: field(form, "title"),
      ownerId: field(form, "ownerId"),
      managerId: field(form, "managerId"),
    };
    const result = await submit(
      opening
        ? {
            type: "editOpening",
            ...fields,
            id: opening.id,
            version: opening.version,
            status: field(form, "status") as HiringOpening["status"],
          }
        : { type: "createOpening", ...fields }
    );
    if (result) {
      navigate("/hiring/" + encodeURIComponent(result.id), { replace: true });
    }
  }
  return (
    <PageLayout>
      <PageHeader title={opening ? t.edit : t.add} back={{ label: t.cancel, to: back }} />
      <form
        key={opening?.version}
        onSubmit={save}
        className="rounded-lg border bg-card p-5 shadow-sm"
      >
        <fieldset disabled={busy} className="grid min-w-0 max-w-2xl gap-5 sm:grid-cols-2">
          <div className="grid gap-2 sm:col-span-2">
            <Label htmlFor="title">{t.job}</Label>
            <Input id="title" name="title" required maxLength={160} defaultValue={opening?.title} />
          </div>
          {(["ownerId", "managerId"] as const).map((fieldName) => (
            <div key={fieldName} className="grid min-w-0 gap-2">
              <Label htmlFor={fieldName}>{fieldName === "ownerId" ? t.owner : t.manager}</Label>
              <select
                className={selectClass}
                name={fieldName}
                id={fieldName}
                required
                defaultValue={opening?.[fieldName] ?? ""}
              >
                <option value="">{t.choose}</option>
                {register.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
          ))}
          {opening && (
            <div className="grid gap-2">
              <Label htmlFor="status">{t.status}</Label>
              <select
                className={selectClass}
                name="status"
                id="status"
                defaultValue={opening.status}
              >
                <StatusOptions closed={opening.status === "closed"} />
              </select>
            </div>
          )}
          {opening?.status === "open" && (
            <p className="text-sm text-muted-foreground sm:col-span-2">
              {t.closure} · {register.retentionDays}
            </p>
          )}
          <div className="space-y-3 sm:col-span-2">
            {changed ? (
              <div role="alert" className="text-sm text-red-700 dark:text-red-300">
                {t.stale}
                <Button
                  variant="link"
                  type="button"
                  onClick={() => {
                    setOpening(latest);
                    reset();
                  }}
                >
                  {t.reload}
                </Button>
              </div>
            ) : (
              feedback
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit">{busy ? t.saving : opening ? t.save : t.create}</Button>
              <Button asChild variant="outline">
                <Link to={back}>{t.cancel}</Link>
              </Button>
            </div>
          </div>
        </fieldset>
      </form>
    </PageLayout>
  );
}
