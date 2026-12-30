import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import {
  ExpenseClaimReviewSettingsInputSchema,
  currencyMinorUnitDigits,
  type ExpenseClaimReviewSettings,
  type WorkspaceMemberDto,
} from "@corely/contracts";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  LoadingSkeleton,
} from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import { DEFAULT_CURRENCY_CODES } from "@corely/web-shared/shared/lib/currency";
import {
  formatMinorUnitDecimal,
  parseMinorUnitDecimal,
} from "@corely/web-shared/shared/lib/money-amount";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { workspacesApi } from "@corely/web-shared/shared/workspaces/workspaces-api";
import { claimErrorText, statusOf, useClaimsCopy, type ClaimsCopy } from "./claims-copy";
import { ClaimsLoadError, CommandFeedback } from "./claims-shared";
import type { ClaimsClient } from "./expense-claims-api";
import { retryOutage, useClaimCommands, useClaimsScope } from "./use-claims";

type Loaded = { settings: ExpenseClaimReviewSettings; members: WorkspaceMemberDto[] };
/** An amount row while it is being typed. Limits leave the reviewer empty. */
type AmountRow = { id: string; currency: string; amount: string; reviewerUserId: string };

const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";
const amountText = (amountCents: number, currency: string) =>
  formatMinorUnitDecimal(amountCents, currencyMinorUnitDigits(currency));

const settingsErrorText = (error: unknown, copy: ClaimsCopy) =>
  statusOf(error) === 409 ? copy.errors.settingsStale : claimErrorText(error, copy);

export function ClaimSettingsPage() {
  const { copy } = useClaimsCopy();
  const { client, loading, queryKey } = useClaimsScope();
  const { activeWorkspaceId } = useWorkspace();
  const commands = useClaimCommands(queryKey, copy);
  const [reloads, setReloads] = useState(0);
  const settingsKey = [...queryKey, "review-settings"];
  const record = useQuery({
    queryKey: settingsKey,
    queryFn: async ({ signal }): Promise<Loaded> => {
      if (!client || !activeWorkspaceId) {
        throw new Error("No active workspace");
      }
      const [settings, { members }] = await Promise.all([
        client.reviewSettings(signal),
        workspacesApi.listMembers(activeWorkspaceId),
      ]);
      return { settings, members: members.filter(({ status }) => status === "ACTIVE") };
    },
    enabled: Boolean(client),
    retry: retryOutage,
    meta: { persist: false },
  });
  const reload = async () => {
    await record.refetch();
    commands.reset();
    setReloads((count) => count + 1);
  };

  return (
    <PageLayout>
      <PageHeader
        title={copy.settings}
        subtitle={copy.settingsSubtitle}
        back={{ label: copy.backSettings, to: "/expenses/claims/review" }}
      />
      {!client ? (
        loading ? (
          <LoadingSkeleton variant="form" label={copy.loading} />
        ) : (
          <p role="alert">{copy.denied}</p>
        )
      ) : record.isError && !record.data ? (
        <ClaimsLoadError error={record.error} copy={copy} onRetry={() => void record.refetch()} />
      ) : !record.data ? (
        <LoadingSkeleton variant="form" label={copy.loading} />
      ) : (
        <>
          <CommandFeedback
            commands={commands}
            copy={copy}
            onReload={() => void reload()}
            reloadLabel={copy.errors.settingsReload}
          />
          <SettingsForm
            key={`${record.data.settings.version}:${reloads}`}
            client={client}
            loaded={record.data}
            settingsKey={settingsKey}
            copy={copy}
            commands={commands}
          />
        </>
      )}
    </PageLayout>
  );
}

function SettingsForm({
  client,
  loaded: { settings, members },
  settingsKey,
  copy,
  commands,
}: {
  client: ClaimsClient;
  loaded: Loaded;
  settingsKey: readonly unknown[];
  copy: ClaimsCopy;
  commands: ReturnType<typeof useClaimCommands>;
}) {
  const queryClient = useQueryClient();
  const { activeWorkspace } = useWorkspace();
  const [reviewer, setReviewer] = useState(settings.reviewerUserId ?? "");
  const [requireMealParticipants, setRequireMealParticipants] = useState(
    settings.requireMealParticipants ?? false
  );
  const [alternate, setAlternate] = useState(settings.alternateReviewerUserId ?? "");
  const [thresholds, setThresholds] = useState<AmountRow[]>(() =>
    settings.thresholds.map(({ currency, amountCents, reviewerUserId }) => ({
      id: crypto.randomUUID(),
      currency,
      amount: amountText(amountCents, currency),
      reviewerUserId,
    }))
  );
  const [limits, setLimits] = useState<AmountRow[]>(() =>
    settings.limits.map(({ currency, amountCents }) => ({
      id: crypto.randomUUID(),
      currency,
      amount: amountText(amountCents, currency),
      reviewerUserId: "",
    }))
  );
  const emptyRow = (): AmountRow => ({
    id: crypto.randomUUID(),
    currency: activeWorkspace?.currency ?? "EUR",
    amount: "",
    reviewerUserId: "",
  });

  function save() {
    const cents = ({ amount, currency }: AmountRow) =>
      parseMinorUnitDecimal(amount, currencyMinorUnitDigits(currency));
    const input = ExpenseClaimReviewSettingsInputSchema.safeParse({
      version: settings.version,
      requireMealParticipants,
      reviewerUserId: reviewer,
      alternateReviewerUserId: alternate || null,
      thresholds: thresholds.map((row) => ({
        currency: row.currency,
        amountCents: cents(row),
        reviewerUserId: row.reviewerUserId,
      })),
      limits: limits.map((row) => ({ currency: row.currency, amountCents: cents(row) })),
    });
    if (!input.success) {
      commands.fail(copy.errors.settingsForm);
      return;
    }
    void commands.run(async () => {
      const saved = await commands.withKey(["settings", input.data], (key) =>
        client.saveReviewSettings(input.data, key)
      );
      queryClient.setQueryData<Loaded>(settingsKey, { settings: saved, members });
      return copy.settingsSaved;
    }, settingsErrorText);
  }

  const people = { members, unavailable: settings.unavailableReviewerIds, copy };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <fieldset className="space-y-5" disabled={commands.pending}>
        <legend className="sr-only">{copy.settings}</legend>
        <Card>
          <CardHeader>
            <CardTitle>{copy.settingsReviewers}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-5 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="claims-reviewer">{copy.defaultReviewer}</Label>
              <ReviewerSelect
                id="claims-reviewer"
                value={reviewer}
                empty={copy.chooseReviewer}
                onChange={setReviewer}
                {...people}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="claims-alternate">{copy.alternateReviewer}</Label>
              <ReviewerSelect
                id="claims-alternate"
                describedBy="claims-alternate-hint"
                value={alternate}
                empty={copy.none}
                onChange={setAlternate}
                {...people}
              />
              <p id="claims-alternate-hint" className="text-sm text-muted-foreground">
                {copy.alternateHint}
              </p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <label className="flex items-center gap-3 text-sm font-medium">
              <input
                type="checkbox"
                checked={requireMealParticipants}
                onChange={(event) => setRequireMealParticipants(event.target.checked)}
              />
              {copy.requireMealParticipants}
            </label>
          </CardContent>
        </Card>
        <AmountRows
          name="threshold"
          title={copy.thresholds}
          hint={copy.thresholdsHint}
          amountLabel={copy.fromAmount}
          addLabel={copy.addThreshold}
          rows={thresholds}
          onChange={setThresholds}
          onAdd={() => setThresholds([...thresholds, emptyRow()])}
          people={people}
          copy={copy}
        />
        <AmountRows
          name="limit"
          title={copy.limits}
          hint={copy.limitsHint}
          amountLabel={copy.limit}
          addLabel={copy.addLimit}
          rows={limits}
          onChange={setLimits}
          onAdd={() => setLimits([...limits, emptyRow()])}
          copy={copy}
        />
        <Button type="submit">{copy.saveSettings}</Button>
      </fieldset>
    </form>
  );
}

type People = { members: WorkspaceMemberDto[]; unavailable: string[]; copy: ClaimsCopy };

function ReviewerSelect({
  id,
  value,
  empty,
  describedBy,
  onChange,
  members,
  unavailable,
  copy,
}: People & {
  id: string;
  value: string;
  empty: string;
  describedBy?: string;
  onChange: (userId: string) => void;
}) {
  const known = members.some(({ userId }) => userId === value);
  return (
    <select
      id={id}
      className={selectClass}
      aria-describedby={describedBy}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">{empty}</option>
      {value && !known && (
        <option value={value}>
          {copy.reviewer} ({copy.noLongerReviewer})
        </option>
      )}
      {members.map(({ userId, name, email }) => (
        <option key={userId} value={userId}>
          {name || email || userId}
          {unavailable.includes(userId) && ` (${copy.noLongerReviewer})`}
        </option>
      ))}
    </select>
  );
}

function AmountRows({
  name,
  title,
  hint,
  amountLabel,
  addLabel,
  rows,
  onChange,
  onAdd,
  people,
  copy,
}: {
  name: string;
  title: string;
  hint: string;
  amountLabel: string;
  addLabel: string;
  rows: AmountRow[];
  onChange: (rows: AmountRow[]) => void;
  onAdd: () => void;
  people?: People;
  copy: ClaimsCopy;
}) {
  const set = (id: string, patch: Partial<AmountRow>) =>
    onChange(rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        {rows.map((row, index) => {
          const id = `claims-${name}-${index}`;
          return (
            <div
              key={row.id}
              role="group"
              aria-label={`${title} ${index + 1}`}
              className="flex flex-wrap items-end gap-3"
            >
              <div className="w-28 space-y-2">
                <Label htmlFor={`${id}-currency`}>{copy.currency}</Label>
                <select
                  id={`${id}-currency`}
                  className={selectClass}
                  value={row.currency}
                  onChange={(event) => set(row.id, { currency: event.target.value })}
                >
                  {[...new Set<string>([...DEFAULT_CURRENCY_CODES, row.currency])].map((code) => (
                    <option key={code}>{code}</option>
                  ))}
                </select>
              </div>
              <div className="w-36 space-y-2">
                <Label htmlFor={`${id}-amount`}>{amountLabel}</Label>
                <Input
                  id={`${id}-amount`}
                  inputMode="decimal"
                  autoComplete="off"
                  value={row.amount}
                  onChange={(event) => set(row.id, { amount: event.target.value })}
                />
              </div>
              {people && (
                <div className="min-w-52 flex-1 space-y-2">
                  <Label htmlFor={`${id}-reviewer`}>{copy.reviewer}</Label>
                  <ReviewerSelect
                    id={`${id}-reviewer`}
                    value={row.reviewerUserId}
                    empty={copy.chooseReviewer}
                    onChange={(reviewerUserId) => set(row.id, { reviewerUserId })}
                    {...people}
                  />
                </div>
              )}
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={`${copy.remove}: ${title} ${index + 1}`}
                onClick={() => onChange(rows.filter(({ id: rowId }) => rowId !== row.id))}
              >
                <Trash2 className="size-4" aria-hidden="true" />
              </Button>
            </div>
          );
        })}
        <Button type="button" variant="outline" disabled={rows.length >= 20} onClick={onAdd}>
          <Plus className="size-4" aria-hidden="true" />
          {addLabel}
        </Button>
      </CardContent>
    </Card>
  );
}
