import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Textarea,
} from "@corely/ui";
import {
  ACCOUNTING_PROFILE_CURRENCY,
  PreviewOpeningBalancesInputSchema,
  type AccountingJurisdiction,
  type PreviewOpeningBalancesInput,
  type PreviewOpeningBalancesOutput,
} from "@corely/contracts";
import { accountingApi } from "@corely/web-shared/lib/accounting-api";
import { PageLoadingSkeleton } from "@corely/web-shared/shared/components/page-loading-skeleton";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { Money } from "../components/Money";
import { AccountingPrerequisiteError } from "../components/accounting-prerequisite-error";
import { accountingQueryKeys } from "../queries/accounting.queryKeys";
import { useAccounts, useSetupStatus } from "../queries";
import { readOpeningBalanceRows } from "./opening-balance-rows";

export function OpeningBalancesPage() {
  const { activeWorkspace } = useWorkspace();
  const { t } = useTranslation();
  const setup = useSetupStatus();
  const permissions = useEffectivePermissions();
  const profile = setup.data?.settings?.reportingProfile;

  if (setup.isLoading || permissions.isLoading) {
    return <PageLoadingSkeleton />;
  }
  const failure = setup.error ?? permissions.error;
  if (failure) {
    return (
      <AccountingPrerequisiteError
        error={failure}
        deniedMessage={t(
          profile?.jurisdiction === "DE"
            ? "accounting.germanProfile.openingDenied"
            : "accounting.pilot.openingDenied"
        )}
        retry={() => {
          void setup.refetch();
          void permissions.refetch();
        }}
      />
    );
  }
  if (
    !profile ||
    !activeWorkspace ||
    profile.legalEntityId !== activeWorkspace.legalEntityId ||
    !hasPermission(permissions.data?.permissions, "accounting.setup.manage")
  ) {
    return (
      <p role="alert" className="container py-8">
        {t(
          profile?.jurisdiction === "DE"
            ? "accounting.germanProfile.openingDenied"
            : "accounting.pilot.openingDenied"
        )}
      </p>
    );
  }
  return (
    <OpeningBalanceReview
      key={`${activeWorkspace.id}:${profile.legalEntityId}`}
      defaultPostingDate={`${profile.fiscalYear}-01-01`}
      jurisdiction={profile.jurisdiction}
      canApprove={hasPermission(permissions.data?.permissions, "accounting.opening.approve")}
    />
  );
}

function OpeningBalanceReview({
  defaultPostingDate,
  jurisdiction,
  canApprove,
}: {
  defaultPostingDate: string;
  jurisdiction: AccountingJurisdiction;
  canApprove: boolean;
}) {
  const { t } = useTranslation();
  const currency = ACCOUNTING_PROFILE_CURRENCY[jurisdiction];
  const copy = jurisdiction === "DE" ? "accounting.germanProfile" : "accounting.pilot";
  const queryClient = useQueryClient();
  const {
    data: chart,
    isLoading: chartLoading,
    error: chartError,
  } = useAccounts({ isActive: true, limit: 1000 });
  const [postingDate, setPostingDate] = useState(defaultPostingDate);
  const [sourceRef, setSourceRef] = useState("");
  const [rows, setRows] = useState("");
  const [error, setError] = useState<string>();
  const [preview, setPreview] = useState<{
    input: PreviewOpeningBalancesInput;
    totals: PreviewOpeningBalancesOutput;
  }>();
  const [entryId, setEntryId] = useState<string>();
  const previewMutation = useMutation({
    mutationFn: (input: PreviewOpeningBalancesInput) => accountingApi.previewOpeningBalances(input),
    onSuccess: (totals, input) => setPreview({ input, totals }),
    onError: (failure) => setError(failure.message),
  });
  const approveMutation = useMutation({
    mutationFn: (review: NonNullable<typeof preview>) =>
      accountingApi.approveOpeningBalances({
        opening: review.input,
        reviewFingerprint: review.totals.reviewFingerprint,
      }),
    onSuccess: (approved) => {
      setEntryId(approved.entryId);
      void queryClient.invalidateQueries({ queryKey: accountingQueryKeys.journalEntries.all() });
      void queryClient.invalidateQueries({ queryKey: accountingQueryKeys.reports.all() });
    },
    onError: (failure) => setError(failure.message),
  });

  const busy = previewMutation.isPending || approveMutation.isPending;
  const accountsById = new Map(chart?.accounts.map((account) => [account.id, account]));

  const resetReview = () => {
    setPreview(undefined);
    setError(undefined);
  };

  const review = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!chart || busy || entryId) {
      return;
    }
    resetReview();
    const read = readOpeningBalanceRows(rows, chart.accounts, currency);
    if ("invalidRow" in read) {
      setError(t("accounting.pilot.invalidRow", { row: read.invalidRow }));
      return;
    }
    const input = PreviewOpeningBalancesInputSchema.safeParse({
      postingDate,
      sourceRef,
      lines: read.lines,
    });
    if (!input.success) {
      setError(t("accounting.pilot.invalidOpening"));
      return;
    }
    const net = input.data.lines.reduce((balance, line) => {
      const amount = BigInt(line.amountMinor);
      return line.direction === "Debit" ? balance + amount : balance - amount;
    }, 0n);
    if (net !== 0n) {
      setError(t("accounting.validation.debitsEqualCredits"));
      return;
    }
    previewMutation.mutate(input.data);
  };

  return (
    <div className="container max-w-4xl space-y-6 py-6">
      <Button asChild variant="outline">
        <Link to="/accounting">{t("accounting.dashboard.title")}</Link>
      </Button>
      <div>
        <h1 className="text-3xl font-bold">{t("accounting.pilot.openingTitle")}</h1>
        <p className="text-muted-foreground">{t(`${copy}.openingDescription`)}</p>
      </div>

      {entryId ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("accounting.pilot.openingApproved")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p>{t("accounting.pilot.approvalReference", { id: entryId })}</p>
            <Button asChild>
              <Link to="/accounting/journal-entries">
                {t("accounting.dashboard.journalEntries")}
              </Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>{t("accounting.pilot.importRows")}</CardTitle>
              <CardDescription>{t(`${copy}.importHint`)}</CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={review}>
                <fieldset
                  disabled={busy || chartLoading || Boolean(chartError)}
                  className="space-y-4"
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="opening-date">{t("accounting.journalEntries.date")}</Label>
                      <Input
                        id="opening-date"
                        type="date"
                        value={postingDate}
                        onChange={(event) => {
                          setPostingDate(event.target.value);
                          resetReview();
                        }}
                        required
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="opening-source">{t("accounting.pilot.sourceRef")}</Label>
                      <Input
                        id="opening-source"
                        value={sourceRef}
                        onChange={(event) => {
                          setSourceRef(event.target.value);
                          resetReview();
                        }}
                        maxLength={500}
                        required
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="opening-rows">{t("accounting.pilot.rowsLabel")}</Label>
                    <p id="opening-columns" className="text-sm text-muted-foreground">
                      {t("accounting.pilot.columns")}
                    </p>
                    <Textarea
                      id="opening-rows"
                      aria-describedby="opening-columns"
                      value={rows}
                      onChange={(event) => {
                        setRows(event.target.value);
                        resetReview();
                      }}
                      maxLength={450000}
                      rows={6}
                      required
                    />
                  </div>
                  <Button type="submit">
                    {t(previewMutation.isPending ? "common.loading" : "accounting.pilot.review")}
                  </Button>
                </fieldset>
              </form>
              {(error || chartError) && (
                <p role="alert" className="mt-4 text-sm text-destructive">
                  {error ?? chartError?.message}
                </p>
              )}
            </CardContent>
          </Card>

          {preview && (
            <Card aria-live="polite">
              <CardHeader>
                <CardTitle>{t("accounting.pilot.reviewTitle")}</CardTitle>
                <CardDescription>
                  {t("accounting.pilot.reviewDescription", {
                    date: preview.input.postingDate,
                    source: preview.input.sourceRef,
                  })}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <dl className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <dt>{t("accounting.journalLines.debit")}</dt>
                    <dd>
                      <Money amountCents={preview.totals.debitMinor} currency={currency} />
                    </dd>
                  </div>
                  <div>
                    <dt>{t("accounting.journalLines.credit")}</dt>
                    <dd>
                      <Money amountCents={preview.totals.creditMinor} currency={currency} />
                    </dd>
                  </div>
                  <div>
                    <dt>{t("accounting.pilot.outstandingItems")}</dt>
                    <dd>{preview.totals.outstandingCount}</dd>
                  </div>
                </dl>
                <div className="max-h-80 overflow-auto rounded-md border">
                  <table className="w-full text-sm">
                    <thead className="bg-muted">
                      <tr>
                        <th className="p-2 text-left" scope="col">
                          {t("accounting.journalLines.account")}
                        </th>
                        <th className="p-2 text-left" scope="col">
                          {t("accounting.journalLines.type")}
                        </th>
                        <th className="p-2 text-right" scope="col">
                          {t("accounting.journalEntries.amount")}
                        </th>
                        <th className="p-2 text-left" scope="col">
                          {t("accounting.pilot.outstandingItems")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.input.lines.map((line, index) => {
                        const account = accountsById.get(line.accountId);
                        const item = line.outstandingItem;
                        return (
                          <tr key={index} className="border-t">
                            <td className="p-2">
                              {account ? `${account.code} ${account.name}` : line.accountId}
                            </td>
                            <td className="p-2">
                              {t(
                                line.direction === "Debit"
                                  ? "accounting.journalLines.debit"
                                  : "accounting.journalLines.credit"
                              )}
                            </td>
                            <td className="p-2 text-right">
                              <Money amountCents={line.amountMinor} currency={currency} />
                            </td>
                            <td className="p-2">
                              {item
                                ? `${item.documentRef} (${item.partyId})${item.dueDate ? ` · ${item.dueDate}` : ""}`
                                : "—"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {canApprove ? (
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setError(undefined);
                      approveMutation.mutate(preview);
                    }}
                  >
                    {t(
                      approveMutation.isPending
                        ? "common.saving"
                        : "accounting.pilot.approveOpening"
                    )}
                  </Button>
                ) : (
                  <p>{t("accounting.pilot.approvalDenied")}</p>
                )}
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
