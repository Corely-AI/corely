import { useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  FinanceFollowUpListSchema,
  FinanceFollowUpPurposeSchema,
  FinanceFollowUpResultSchema,
  FinanceFollowUpSettingsSchema,
  FinanceFollowUpStateSchema,
  WorkspaceMembershipRoleSchema,
  type FinanceFollowUpAction,
  type FinanceFollowUpItem,
  type FinanceFollowUpSettings,
  type WorkspaceMemberDto,
} from "@corely/contracts";
import {
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  Input,
  LoadingSkeleton,
  Skeleton,
  Textarea,
} from "@corely/ui";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { CrudListPageLayout } from "@corely/web-shared/shared/crud";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { workspacesApi } from "@corely/web-shared/shared/workspaces/workspaces-api";

const apiPath = "/finance-inbox/follow-ups";
const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";
const states = { DUE: "Due", SNOOZED: "Snoozed", DISMISSED: "Dismissed", RESOLVED: "Resolved" };
const purposes = { REVIEW: "Review", PAYMENT: "Outstanding payment", CREDIT: "Credit evidence" };

export function FinanceFollowUpsPage() {
  const { activeWorkspaceId } = useWorkspace();
  const { user } = useAuth();
  const { t } = useTranslation();
  if (!activeWorkspaceId || !user?.userId) {
    return (
      <LoadingSkeleton
        variant="list"
        label={t("financeFollowUps.loading", "Loading finance follow-ups")}
      />
    );
  }
  return (
    <FinanceFollowUps
      key={JSON.stringify([activeWorkspaceId, user.userId])}
      workspaceId={activeWorkspaceId}
      userId={user.userId}
    />
  );
}

function FinanceFollowUps({ workspaceId, userId }: { workspaceId: string; userId: string }) {
  const { t } = useTranslation();
  const cache = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [pagination, setPagination] = useState<{ filters: string; cursors: string[] }>({
    filters: "",
    cursors: [],
  });
  const request = useRef<{ input: string; key: string } | null>(null);
  const batchId = params.get("batchId") ?? undefined;
  const state = FinanceFollowUpStateSchema.safeParse(params.get("state")).data;
  const filters = JSON.stringify([batchId, state]);
  const cursorHistory = pagination.filters === filters ? pagination.cursors : [];
  const cursor = cursorHistory.at(-1);
  const prefix = ["finance-follow-ups", userId, workspaceId];
  const result = useQuery({
    queryKey: [...prefix, batchId, state, cursor],
    queryFn: async ({ signal }) => {
      const search = new URLSearchParams();
      if (batchId) search.set("batchId", batchId);
      if (state) search.set("state", state);
      if (cursor) search.set("cursor", cursor);
      const raw = await apiClient.request(
        `${apiPath}?${search}`,
        { method: "GET" },
        { workspaceId, signal }
      );
      return FinanceFollowUpListSchema.parse(raw);
    },
    meta: { persist: false },
  });
  const members = useQuery({
    queryKey: ["finance-follow-up-members", userId, workspaceId],
    enabled: Boolean(result.data?.canManage),
    queryFn: async () =>
      (await workspacesApi.listMembers(workspaceId)).members.filter(
        ({ status }) => status === "ACTIVE"
      ),
    meta: { persist: false },
  });
  const actions = useMutation({
    mutationFn: async (action: FinanceFollowUpAction) => {
      const current = JSON.stringify(action);
      if (!request.current || request.current.input !== current) {
        request.current = { input: current, key: apiClient.generateIdempotencyKey() };
      }
      const saved = FinanceFollowUpResultSchema.parse(
        await apiClient.request(
          `${apiPath}/actions`,
          { method: "POST", headers: { "Content-Type": "application/json" }, body: current },
          { workspaceId, idempotencyKey: request.current.key }
        )
      );
      return { draft: saved.draft ?? null };
    },
    onSuccess: async () => {
      request.current = null;
      await cache.invalidateQueries({ queryKey: prefix });
    },
  });
  const save = useMutation({
    mutationFn: async (input: FinanceFollowUpSettings) => {
      return FinanceFollowUpSettingsSchema.parse(
        await apiClient.request(
          `${apiPath}/settings`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(input),
          },
          { workspaceId }
        )
      );
    },
    onSuccess: () => cache.invalidateQueries({ queryKey: prefix }),
  });
  const title = t("financeFollowUps.title", "Finance follow-ups");
  return (
    <CrudListPageLayout
      title={title}
      primaryAction={
        batchId && (
          <Button asChild size="sm" variant="outline">
            <Link to={`/finance/payment-batches/${encodeURIComponent(batchId)}`}>
              {t("financeFollowUps.openBatch", "Open payment batch")}
            </Link>
          </Button>
        )
      }
      filters={
        <label className="block min-w-48 text-sm">
          {t("financeFollowUps.status", "Follow-up status")}
          <select
            className={selectClass}
            value={state ?? ""}
            onChange={(event) => {
              const next = new URLSearchParams(params);
              if (event.target.value) next.set("state", event.target.value);
              else next.delete("state");
              setPagination({ filters: "", cursors: [] });
              setParams(next);
            }}
          >
            <option value="">{t("financeFollowUps.all", "All statuses")}</option>
            {FinanceFollowUpStateSchema.options.map((value) => (
              <option key={value} value={value}>
                {t(`financeFollowUps.state.${value}`, states[value])}
              </option>
            ))}
          </select>
        </label>
      }
    >
      <div className="space-y-4">
        {result.data?.settings && (
          <ReminderSettings
            key={result.data.settings.version}
            settings={result.data.settings}
            members={members.data ?? []}
            save={(input) => save.mutateAsync(input)}
            pending={save.isPending}
            error={save.error?.message}
          />
        )}
        {result.isLoading && (
          <LoadingSkeleton label={t("financeFollowUps.loading", "Loading finance follow-ups")}>
            <div className="space-y-3 rounded-xl border bg-card p-4">
              <Skeleton className="h-5 w-48 max-w-full" />
              <Skeleton className="h-4 w-56 max-w-full" />
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-8 w-40" />
            </div>
          </LoadingSkeleton>
        )}
        {result.error && (
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert">
              {t("financeFollowUps.unavailable", "Follow-ups could not be loaded.")}
            </p>
            <Button
              size="sm"
              variant="outline"
              disabled={result.isFetching}
              onClick={() => void result.refetch()}
            >
              {t("common.retry", "Retry")}
            </Button>
          </div>
        )}
        {result.data && !result.data.items.length && (
          <EmptyState
            title={
              result.data.nextCursor
                ? t("financeFollowUps.emptyPage", "No follow-ups on this page.")
                : t("financeFollowUps.empty", "No follow-ups match these filters.")
            }
          />
        )}
        {result.data?.items.length ? (
          <ul className="space-y-3">
            {result.data.items.map((item) => (
              <li key={JSON.stringify(item.reference)}>
                <FollowUpCard
                  item={item}
                  members={members.data ?? []}
                  canManage={result.data.canManage}
                  externalDraftsAvailable={result.data.externalDraftsAvailable}
                  pending={actions.isPending}
                  act={actions.mutateAsync}
                />
              </li>
            ))}
          </ul>
        ) : null}
        {actions.error && <p role="alert">{actions.error.message}</p>}
        {(cursor || result.data?.nextCursor) && (
          <div className="flex flex-wrap gap-2">
            {cursor && (
              <Button
                variant="outline"
                onClick={() => setPagination({ filters, cursors: cursorHistory.slice(0, -1) })}
              >
                {t("financeFollowUps.previous", "Previous")}
              </Button>
            )}
            {result.data?.nextCursor && (
              <Button
                variant="outline"
                onClick={() => {
                  if (result.data.nextCursor)
                    setPagination({ filters, cursors: [...cursorHistory, result.data.nextCursor] });
                }}
              >
                {t("financeFollowUps.next", "Next")}
              </Button>
            )}
          </div>
        )}
      </div>
    </CrudListPageLayout>
  );
}

function MemberOptions({ members }: { members: WorkspaceMemberDto[] }) {
  return members.map((member) => (
    <option key={member.userId} value={member.userId}>
      {member.name || member.email || member.userId}
    </option>
  ));
}

function ReminderSettings({
  settings,
  members,
  save,
  pending,
  error,
}: {
  settings: FinanceFollowUpSettings;
  members: WorkspaceMemberDto[];
  save: (input: FinanceFollowUpSettings) => Promise<FinanceFollowUpSettings>;
  pending: boolean;
  error?: string;
}) {
  const { t } = useTranslation();
  const [validation, setValidation] = useState<string>();
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const from = String(form.get("quiet-from") ?? "");
    const until = String(form.get("quiet-until") ?? "");
    const rule = (purpose: keyof FinanceFollowUpSettings["rules"]) => ({
      offsetDays: Number(form.get(`offset-${purpose}`)),
      recipientRole: String(form.get(`role-${purpose}`) ?? "") || null,
      recipientUserId: String(form.get(`member-${purpose}`) ?? "") || null,
    });
    const parsed = FinanceFollowUpSettingsSchema.safeParse({
      version: settings.version,
      active: form.has("active"),
      timeZone: String(form.get("time-zone") ?? ""),
      quietHours: from || until ? { from, until } : null,
      rules: { REVIEW: rule("REVIEW"), PAYMENT: rule("PAYMENT"), CREDIT: rule("CREDIT") },
      channels: [
        form.has("in-app") ? "IN_APP" : null,
        form.has("external-drafts") ? "EXTERNAL_DRAFT" : null,
      ].filter(Boolean),
      maximumAttempts: Number(form.get("maximum-attempts")),
      repeatAfterHours: Number(form.get("repeat-hours")),
    });
    setValidation(parsed.success ? undefined : parsed.error.issues[0]?.message);
    if (parsed.success) void save(parsed.data).catch(() => undefined);
  };
  return (
    <details className="rounded-md border bg-card p-4">
      <summary className="cursor-pointer font-medium">
        {t("financeFollowUps.settings", "Workspace reminder settings")}
      </summary>
      <form className="mt-4 max-w-3xl space-y-4" onSubmit={onSubmit}>
        <label className="flex items-center gap-2 text-sm">
          <input name="active" type="checkbox" defaultChecked={settings.active} />
          {t("financeFollowUps.active", "Enable scheduled reminders")}
        </label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm">
            {t("financeFollowUps.timeZone", "Time zone")}
            <Input name="time-zone" defaultValue={settings.timeZone} required />
          </label>
          <label className="text-sm">
            {t("financeFollowUps.quietFrom", "Quiet hours start")}
            <Input name="quiet-from" type="time" defaultValue={settings.quietHours?.from} />
          </label>
          <label className="text-sm">
            {t("financeFollowUps.quietUntil", "Quiet hours end")}
            <Input name="quiet-until" type="time" defaultValue={settings.quietHours?.until} />
          </label>
        </div>
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">
            {t("financeFollowUps.responsibility", "Responsible people and due offsets")}
          </legend>
          {FinanceFollowUpPurposeSchema.options.map((purpose) => (
            <div
              key={purpose}
              className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(8rem,1fr)_8rem_repeat(2,minmax(9rem,1fr))]"
            >
              <span className="text-sm">
                {t(`financeFollowUps.purpose.${purpose}`, purposes[purpose])}
              </span>
              <label className="text-sm">
                {t("financeFollowUps.offset", "Days after due date")}
                <Input
                  name={`offset-${purpose}`}
                  type="number"
                  min={0}
                  max={90}
                  required
                  defaultValue={settings.rules[purpose].offsetDays}
                />
              </label>
              <label className="text-sm">
                {t("financeFollowUps.role", "Workspace role")}
                <select
                  className={selectClass}
                  name={`role-${purpose}`}
                  defaultValue={settings.rules[purpose].recipientRole ?? ""}
                >
                  <option value="">{t("financeFollowUps.anyRole", "Any eligible role")}</option>
                  {WorkspaceMembershipRoleSchema.options.map((role) => (
                    <option key={role} value={role}>
                      {t(`financeFollowUps.role.${role}`, {
                        defaultValue: role.charAt(0) + role.slice(1).toLowerCase(),
                      })}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm">
                {t("financeFollowUps.recipient", "Recipient")}
                <select
                  className={selectClass}
                  name={`member-${purpose}`}
                  defaultValue={settings.rules[purpose].recipientUserId ?? ""}
                >
                  <option value="">
                    {t("financeFollowUps.manualRecipient", "Assign when tracking")}
                  </option>
                  <MemberOptions members={members} />
                </select>
              </label>
            </div>
          ))}
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">
            {t("financeFollowUps.attempts", "Maximum attempts")}
            <Input
              name="maximum-attempts"
              type="number"
              min={1}
              max={5}
              required
              defaultValue={settings.maximumAttempts}
            />
          </label>
          <label className="text-sm">
            {t("financeFollowUps.repeat", "Hours between attempts")}
            <Input
              name="repeat-hours"
              type="number"
              min={12}
              max={168}
              required
              defaultValue={settings.repeatAfterHours}
            />
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            name="in-app"
            type="checkbox"
            defaultChecked={settings.channels.includes("IN_APP")}
          />
          {t("financeFollowUps.inApp", "In-app reminders")}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            name="external-drafts"
            type="checkbox"
            defaultChecked={settings.channels.includes("EXTERNAL_DRAFT")}
          />
          {t("financeFollowUps.external", "Allow confirming an external draft")}
        </label>
        {(validation || error) && <p role="alert">{validation || error}</p>}
        <Button type="submit" disabled={pending}>
          {t("financeFollowUps.saveSettings", "Save reminder settings")}
        </Button>
      </form>
    </details>
  );
}

type Decision = "SNOOZE" | "REASSIGN" | "DISMISS" | "DRAFT_EXTERNAL";
const decisionLabels: Record<Decision, string> = {
  SNOOZE: "Snooze",
  REASSIGN: "Reassign",
  DISMISS: "Dismiss",
  DRAFT_EXTERNAL: "Create external draft",
};

function FollowUpCard({
  item,
  members,
  canManage,
  externalDraftsAvailable,
  pending,
  act,
}: {
  item: FinanceFollowUpItem;
  members: WorkspaceMemberDto[];
  canManage: boolean;
  externalDraftsAvailable: boolean;
  pending: boolean;
  act: (action: FinanceFollowUpAction) => Promise<{ draft: string | null }>;
}) {
  const { t } = useTranslation();
  const [decision, setDecision] = useState<Decision>();
  const [draft, setDraft] = useState<string | null>(null);
  const reference = item.reference;
  const ownerLink =
    reference.kind === "BATCH"
      ? `/finance/payment-batches/${encodeURIComponent(reference.batchId)}`
      : reference.source === "CLAIM"
        ? `/expenses/claims/${encodeURIComponent(reference.id)}`
        : `/purchasing/vendor-bills/${encodeURIComponent(reference.id)}`;
  const base = { reference, sourceRevision: item.sourceRevision, version: item.version };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const reason = String(form.get("reason") ?? "");
    const command: FinanceFollowUpAction | null =
      decision === "DRAFT_EXTERNAL" && form.has("confirm")
        ? { ...base, action: decision, confirmed: true }
        : decision === "SNOOZE"
          ? { ...base, action: decision, until: String(form.get("until") ?? ""), reason }
          : decision === "REASSIGN"
            ? {
                ...base,
                action: decision,
                recipientUserId: String(form.get("member") ?? ""),
                reason,
              }
            : decision === "DISMISS"
              ? { ...base, action: decision, reason }
              : null;
    if (command) {
      try {
        const response = await act(command);
        setDraft(response.draft);
        setDecision(undefined);
      } catch {
        // The parent exposes the command error to the operator.
      }
    }
  };
  const recipient = members.find((member) => member.userId === item.recipientUserId);
  const available: Decision[] = ["SNOOZE", "DISMISS"];
  if (canManage) available.push("REASSIGN");
  if (externalDraftsAvailable) available.push("DRAFT_EXTERNAL");
  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <Link
              to={ownerLink}
              className="break-words font-medium text-primary underline-offset-4 hover:underline"
            >
              {item.label}
            </Link>
            <p className="text-sm text-muted-foreground">
              {t(`financeFollowUps.purpose.${reference.purpose}`, purposes[reference.purpose])}{" "}
              <span aria-hidden="true">·</span>{" "}
              {t("financeFollowUps.dueOn", "Due {{date}}", { date: item.dueOn })}
            </p>
          </div>
          <Badge variant={item.state === "DUE" ? "default" : "outline"}>
            {t(`financeFollowUps.state.${item.state}`, states[item.state])}
          </Badge>
        </div>
        {recipient && (
          <p className="text-sm">
            {t("financeFollowUps.assignedTo", "Assigned to {{name}}", {
              name: recipient.name || recipient.email,
            })}
          </p>
        )}
        {item.snoozedUntil && (
          <p className="text-sm">
            {t("financeFollowUps.snoozedUntil", "Snoozed until {{date}}", {
              date: item.snoozedUntil,
            })}
          </p>
        )}
        {item.nextReminderAt && (
          <p className="text-sm">
            {t("financeFollowUps.nextReminder", "Next reminder {{date}}", {
              date: new Intl.DateTimeFormat(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
              }).format(new Date(item.nextReminderAt)),
            })}
          </p>
        )}
        {item.canAct && item.state !== "RESOLVED" && (
          <div className="flex flex-wrap gap-2">
            {item.canTrack && (
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => {
                  void act({ ...base, action: "TRACK" }).catch(() => undefined);
                }}
              >
                {t("financeFollowUps.track", "Start reminders")}
              </Button>
            )}
            {item.state !== "DISMISSED" &&
              available.map((value) => (
                <Button
                  key={value}
                  variant="ghost"
                  size="sm"
                  disabled={pending}
                  onClick={() => setDecision(value)}
                >
                  {t(`financeFollowUps.action.${value}`, decisionLabels[value])}
                </Button>
              ))}
          </div>
        )}
        {item.canAct && item.state !== "RESOLVED" && decision && (
          <form onSubmit={submit} className="max-w-xl space-y-3 rounded-md border p-3">
            {decision === "SNOOZE" && (
              <label className="text-sm">
                {t("financeFollowUps.until", "Snooze date")}
                <Input name="until" type="date" required />
              </label>
            )}
            {decision === "REASSIGN" && (
              <label className="text-sm">
                {t("financeFollowUps.recipient", "Recipient")}
                <select
                  name="member"
                  className={selectClass}
                  required
                  defaultValue={item.recipientUserId ?? ""}
                >
                  <option value="">
                    {t("financeFollowUps.chooseRecipient", "Choose a workspace member")}
                  </option>
                  <MemberOptions members={members} />
                </select>
              </label>
            )}
            {decision === "DRAFT_EXTERNAL" ? (
              <label className="flex items-center gap-2 text-sm">
                <input name="confirm" type="checkbox" required />
                {t("financeFollowUps.confirmDraft", "Confirm creating a draft for manual review")}
              </label>
            ) : (
              <label className="text-sm">
                {t("financeFollowUps.reason", "Reason")}
                <Textarea name="reason" maxLength={300} required />
              </label>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm" disabled={pending}>
                {t(`financeFollowUps.action.${decision}`, decisionLabels[decision])}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setDecision(undefined)}
              >
                {t("common.cancel", "Cancel")}
              </Button>
            </div>
          </form>
        )}
        {draft && (
          <label className="block text-sm">
            {t("financeFollowUps.draft", "Draft message")}
            <Textarea readOnly value={draft} />
          </label>
        )}
        {item.history.length > 0 && (
          <details className="text-sm">
            <summary>{t("financeFollowUps.history", "Follow-up history")}</summary>
            <ul className="ml-4 list-disc">
              {item.history.map(({ action, at, reason }, index) => (
                <li key={`${at}:${index}`}>
                  {t(`financeFollowUps.historyAction.${action}`, action)}{" "}
                  <time dateTime={at}>
                    {new Intl.DateTimeFormat(undefined, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }).format(new Date(at))}
                  </time>
                  {reason && <p className="break-words">{reason}</p>}
                </li>
              ))}
            </ul>
          </details>
        )}
      </CardContent>
    </Card>
  );
}
