import {
  BudgetMonthSchema,
  type BudgetDraft,
  type BudgetPublish,
  type BudgetVersion,
} from "@corely/contracts";
import {
  Alert,
  AlertDescription,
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
import { CrudListPageLayout, PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { useBudgetApi } from "./budget-api";
import { useBudgetCopy } from "./budget-copy";
import { BudgetDraftEditor, BudgetPublishEditor } from "./budget-editors";
import { BudgetVariancePanel } from "./budget-variance-panel";

const statusOf = (error: unknown) =>
  typeof error === "object" && error !== null && "status" in error ? Number(error.status) : 0;
const denied = (error: unknown) => [401, 403].includes(statusOf(error));
type Api = ReturnType<typeof useBudgetApi>;

export function BudgetsPage() {
  const { activeWorkspaceId } = useWorkspace();
  const { user } = useAuth();
  const { month } = useParams();
  const { copy } = useBudgetCopy();
  const api = useBudgetApi(activeWorkspaceId ?? "");
  const scope = JSON.stringify([user?.userId, user?.activeTenantId, activeWorkspaceId]);
  if (!activeWorkspaceId) {
    return (
      <PageLayout>
        <PageHeader title={copy.title} />
        <p role="status">{copy.denied}</p>
      </PageLayout>
    );
  }
  return month ? (
    <BudgetPeriod key={`${scope}:${month}`} month={month} api={api} scope={scope} />
  ) : (
    <BudgetPeriods key={scope} api={api} scope={scope} />
  );
}

function BudgetPeriods({ scope, api }: { scope: string; api: Api }) {
  const { copy, monthLabel } = useBudgetCopy();
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: ["budgets", scope, "list"],
    queryFn: ({ signal }) => api.list(signal),
    retry: false,
  });
  return (
    <CrudListPageLayout
      title={copy.periods}
      toolbar={
        query.isSuccess && query.data.canManage ? (
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              const month = BudgetMonthSchema.safeParse(
                new FormData(event.currentTarget).get("month")
              );
              if (month.success) {
                navigate(`/budgets/${month.data}`);
              }
            }}
          >
            <Label className="space-y-1">
              <span>{copy.newPeriod}</span>
              <Input name="month" type="month" required />
            </Label>
            <Button type="submit">{copy.open}</Button>
          </form>
        ) : undefined
      }
    >
      {query.isPending ? (
        <LoadingSkeleton variant="list" label={copy.loading} />
      ) : query.isError ? (
        <div role="alert" className="space-y-2">
          <p>{denied(query.error) ? copy.denied : copy.failed}</p>
          <Button variant="outline" onClick={() => void query.refetch()}>
            {copy.retry}
          </Button>
        </div>
      ) : query.data.periods.length === 0 ? (
        <EmptyState title={copy.empty} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{copy.month}</TableHead>
                <TableHead>{copy.published}</TableHead>
                <TableHead>{copy.draft}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {query.data.periods.map((period) => (
                <TableRow key={period.month}>
                  <TableCell>
                    <Link
                      className="font-medium text-primary underline-offset-4 hover:underline"
                      to={`/budgets/${period.month}`}
                    >
                      {monthLabel(period.month)}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {period.publishedVersion ? `#${period.publishedVersion}` : "—"}
                  </TableCell>
                  <TableCell>
                    {period.currentVersion !== period.publishedVersion
                      ? `#${period.currentVersion}`
                      : "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </CrudListPageLayout>
  );
}

function BudgetPeriod({ scope, api, month }: { scope: string; api: Api; month: string }) {
  const { copy, money, monthLabel, locale } = useBudgetCopy();
  const monthIsValid = BudgetMonthSchema.safeParse(month).success;
  const client = useQueryClient();
  const key = ["budgets", scope, month];
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.detail(month, signal),
    enabled: monthIsValid,
    retry: false,
  });
  const latest = query.data?.versions[0];
  const published = query.data?.versions.find(({ status }) => status === "published");
  const [draftBase, setDraftBase] = useState<BudgetVersion | null>();
  const editing = draftBase !== undefined;
  const replay = useRef<{ fingerprint: string; id: string }>();
  const write = useMutation({
    mutationFn: ({
      action,
      input,
    }: {
      action: "draft" | "publish";
      input: BudgetDraft | BudgetPublish;
    }) => {
      const fingerprint = JSON.stringify([action, input]);
      if (replay.current?.fingerprint !== fingerprint) {
        replay.current = { fingerprint, id: crypto.randomUUID() };
      }
      return api.write(month, action, input, replay.current.id);
    },
    onSuccess: async () => {
      toast.success(copy.saved);
      await client.invalidateQueries({ queryKey: ["budgets", scope] });
      setDraftBase(undefined);
    },
    onError: (error) => {
      if (denied(error)) {
        void query.refetch();
      }
    },
  });
  const total = (version: BudgetVersion) =>
    money(version.allocations.reduce((sum, item) => sum + item.amountCents, 0));
  const errorCopy = denied(write.error)
    ? copy.denied
    : statusOf(write.error) === 409
      ? copy.stale
      : statusOf(write.error) === 400
        ? copy.invalid
        : copy.saveFailed;

  return (
    <PageLayout>
      <PageHeader
        title={monthIsValid ? monthLabel(month) : copy.title}
        back={{ label: copy.back, to: "/budgets" }}
        actions={
          query.isSuccess && query.data.canManage && latest ? (
            <Button
              variant={editing ? "outline" : "default"}
              onClick={() => {
                write.reset();
                setDraftBase(editing ? undefined : latest);
              }}
            >
              {editing ? copy.cancel : latest.status === "published" ? copy.change : copy.edit}
            </Button>
          ) : undefined
        }
      />
      {!monthIsValid ? (
        <p role="alert">{copy.invalid}</p>
      ) : query.isPending ? (
        <LoadingSkeleton variant="detail" label={copy.loading} />
      ) : query.isError ? (
        <div role="alert" className="space-y-2">
          <p>{denied(query.error) ? copy.denied : copy.failed}</p>
          <Button variant="outline" onClick={() => void query.refetch()}>
            {copy.retry}
          </Button>
        </div>
      ) : (
        <>
          {latest ? (
            <section
              className="space-y-3 rounded-lg border bg-card p-4 sm:p-5"
              aria-label={copy.allocations}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">{copy.allocations}</h2>
                <Badge variant={latest.status === "published" ? "default" : "secondary"}>
                  {copy[latest.status]} #{latest.version}
                </Badge>
              </div>
              <p>
                {copy.planned} <strong className="tabular-nums">{total(latest)}</strong>
              </p>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{copy.category}</TableHead>
                      <TableHead>{copy.scope}</TableHead>
                      <TableHead className="text-right">{copy.amount}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {latest.allocations.map((item, index) => (
                      <TableRow key={index}>
                        <TableCell>{item.category}</TableCell>
                        <TableCell>
                          {item.target
                            ? `${copy[item.dimension]} · ${item.target}`
                            : copy[item.dimension]}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {money(item.amountCents)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </section>
          ) : (
            <p className="text-muted-foreground">{copy.noVersions}</p>
          )}
          {latest && <BudgetVariancePanel month={month} scope={scope} api={api} />}
          {write.isError && (
            <Alert className="space-y-2 border-destructive/50">
              <AlertDescription>{errorCopy}</AlertDescription>
              {statusOf(write.error) === 409 && (
                <Button
                  variant="outline"
                  onClick={async () => {
                    const refreshed = await query.refetch();
                    if (refreshed.isSuccess) {
                      if (editing) {
                        setDraftBase(refreshed.data.versions[0] ?? null);
                      }
                      write.reset();
                    }
                  }}
                >
                  {copy.reload}
                </Button>
              )}
            </Alert>
          )}
          {query.data.canManage && (!latest || editing) && (
            <BudgetDraftEditor
              key={`draft:${draftBase?.version ?? 0}`}
              copy={copy}
              version={draftBase ?? undefined}
              busy={write.isPending}
              onFocus={() => {
                if (!editing) {
                  setDraftBase(null);
                }
              }}
              onSave={(input) => write.mutate({ action: "draft", input })}
            />
          )}
          {query.data.canPublish && !editing && latest?.status === "draft" && (
            <BudgetPublishEditor
              key={`publish:${latest.version}`}
              copy={copy}
              version={latest}
              busy={write.isPending}
              firstDate={published?.effectiveFrom ?? `${month}-01`}
              onPublish={(input) => write.mutate({ action: "publish", input })}
            />
          )}
          {latest && (
            <section className="space-y-3 rounded-lg border bg-card p-4 sm:p-5">
              <h2 className="text-lg font-semibold">{copy.history}</h2>
              <ul className="space-y-2">
                {query.data.versions.map((version) => (
                  <li key={version.version}>
                    <details className="rounded-md border px-3 py-2">
                      <summary className="cursor-pointer break-words">
                        <span className="font-medium">
                          #{version.version} · {copy[version.status]}
                        </span>{" "}
                        · {total(version)} · {version.reason}
                      </summary>
                      <div className="mt-2 space-y-1 break-words text-sm text-muted-foreground">
                        <p>
                          {copy.author} {version.actorId} ·{" "}
                          {new Date(version.recordedAt).toLocaleString(locale)}
                        </p>
                        {version.effectiveFrom && (
                          <p>
                            {copy.effective} {version.effectiveFrom}
                          </p>
                        )}
                        <ul>
                          {version.allocations.map((item, index) => (
                            <li key={index}>
                              {item.category} {item.target && `· ${item.target}`} ·{" "}
                              {money(item.amountCents)}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </details>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </PageLayout>
  );
}
