import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  VietnameseVatClassificationSchema,
  VietnameseVatProfileSetupInputSchema,
  type VietnameseVatClassification,
  type VietnameseVatProfileSetupInput,
} from "@corely/contracts";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
} from "@corely/ui";
import {
  approveVietnameseVatProfile,
  getVietnameseVatSetup,
} from "@corely/web-shared/lib/vietnamese-vat-api";
import { withWorkspace } from "@corely/web-shared/shared/workspaces/workspace-query-keys";

type ClassificationDraft = Omit<VietnameseVatClassification, "treatment"> & {
  rowId: string;
  treatment: VietnameseVatClassification["treatment"] | "";
};

function newClassification(): ClassificationDraft {
  return { rowId: crypto.randomUUID(), id: "", label: "", legalBasis: "", treatment: "" };
}

export function VietnameseOutputVatCard({
  workspaceId,
  legalEntityId,
  companyName,
}: {
  workspaceId: string;
  legalEntityId: string;
  companyName: string;
}) {
  const { t, i18n } = useTranslation();
  const [rows, setRows] = useState(() => [newClassification()]);
  const [confirmed, setConfirmed] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const queryClient = useQueryClient();
  const queryKey = withWorkspace(["vietnamese-output-vat", "setup"], workspaceId);
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => getVietnameseVatSetup(signal),
    retry: false,
  });
  const approve = useMutation({
    mutationFn: (input: VietnameseVatProfileSetupInput) => approveVietnameseVatProfile(input),
    onSuccess: (profile) => {
      queryClient.setQueryData(queryKey, profile);
      void queryClient.invalidateQueries({
        queryKey: withWorkspace(["invoice-vietnamese-vat-profile"], workspaceId),
      });
    },
    onError: () => void query.refetch(),
  });

  function change(rowId: string, patch: Partial<ClassificationDraft>) {
    setRows((current) => current.map((row) => (row.rowId === rowId ? { ...row, ...patch } : row)));
    setConfirmed(false);
    setInvalid(false);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = VietnameseVatProfileSetupInputSchema.safeParse({
      legalEntityId,
      accountantConfirmed: confirmed,
      classifications: rows,
    });
    setInvalid(!result.success);
    if (result.success) {
      approve.mutate(result.data);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("accounting.vietnameseVat.title")}</CardTitle>
        <CardDescription>{t("accounting.vietnameseVat.scope", { companyName })}</CardDescription>
      </CardHeader>
      <CardContent>
        {query.isLoading ? (
          <p role="status">{t("invoices.vietnameseVat.loading")}</p>
        ) : query.isError ? (
          <div className="space-y-2">
            <p role="alert">{t("invoices.vietnameseVat.unavailable")}</p>
            <Button type="button" variant="outline" onClick={() => void query.refetch()}>
              {t("common.retry")}
            </Button>
          </div>
        ) : query.data ? (
          <div className="space-y-3">
            <p role="status" className="text-sm text-muted-foreground">
              {t("accounting.vietnameseVat.approved", {
                date: new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(
                  new Date(query.data.reviewedAt)
                ),
                version: query.data.ruleVersion,
              })}
            </p>
            <ul className="space-y-2">
              {query.data.classifications.map(({ id, label, treatment, legalBasis }) => (
                <li key={id} className="space-y-1 rounded-md border p-3">
                  <p className="font-medium">
                    {label} · {t(`invoices.vietnameseVat.${treatment}`)}
                  </p>
                  <p className="break-words text-sm text-muted-foreground">
                    {id} · {legalBasis}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <fieldset disabled={approve.isPending} className="space-y-4">
              {rows.map((row, index) => (
                <fieldset key={row.rowId} className="min-w-0 space-y-3 rounded-md border px-3 pb-3">
                  <legend className="px-1 text-sm font-medium">
                    {t("accounting.vietnameseVat.row", { number: index + 1 })}
                  </legend>
                  <div className="grid gap-3 md:grid-cols-2">
                    <label className="space-y-1 text-sm">
                      <span>{t("accounting.vietnameseVat.id")}</span>
                      <Input
                        value={row.id}
                        maxLength={80}
                        required
                        pattern="[A-Za-z0-9._\-]+"
                        onChange={(event) => change(row.rowId, { id: event.target.value })}
                      />
                    </label>
                    <label className="space-y-1 text-sm">
                      <span>{t("accounting.vietnameseVat.label")}</span>
                      <Input
                        value={row.label}
                        maxLength={120}
                        required
                        onChange={(event) => change(row.rowId, { label: event.target.value })}
                      />
                    </label>
                    <label className="space-y-1 text-sm">
                      <span>{t("accounting.vietnameseVat.rate")}</span>
                      <select
                        required
                        value={row.treatment}
                        onChange={(event) => {
                          const valid = VietnameseVatClassificationSchema.shape.treatment.safeParse(
                            event.target.value
                          );
                          change(row.rowId, { treatment: valid.data ?? "" });
                        }}
                        className="h-10 w-full rounded-md border border-input bg-background px-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <option value="">{t("accounting.vietnameseVat.chooseRate")}</option>
                        {VietnameseVatClassificationSchema.shape.treatment.options.map(
                          (treatment) => (
                            <option key={treatment} value={treatment}>
                              {t(`invoices.vietnameseVat.${treatment}`)}
                            </option>
                          )
                        )}
                      </select>
                    </label>
                    <label className="space-y-1 text-sm">
                      <span>{t("accounting.vietnameseVat.legalBasis")}</span>
                      <Input
                        value={row.legalBasis}
                        maxLength={300}
                        required
                        onChange={(event) => change(row.rowId, { legalBasis: event.target.value })}
                      />
                    </label>
                  </div>
                  {rows.length > 1 && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setRows((current) => current.filter(({ rowId }) => rowId !== row.rowId));
                        setConfirmed(false);
                        setInvalid(false);
                      }}
                    >
                      {t("accounting.vietnameseVat.remove")}
                    </Button>
                  )}
                </fieldset>
              ))}
              {rows.length < 50 && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setRows((current) => [...current, newClassification()]);
                    setConfirmed(false);
                  }}
                >
                  {t("accounting.vietnameseVat.add")}
                </Button>
              )}
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={confirmed}
                  className="mt-0.5 size-4"
                  onChange={(event) => setConfirmed(event.target.checked)}
                />
                <span>{t("accounting.vietnameseVat.confirm")}</span>
              </label>
              {invalid && (
                <p role="alert" className="text-sm text-destructive">
                  {t("accounting.vietnameseVat.invalid")}
                </p>
              )}
              {approve.isError && (
                <p role="alert" className="text-sm text-destructive">
                  {t("accounting.vietnameseVat.saveFailed")}
                </p>
              )}
              <Button type="submit" disabled={!confirmed || approve.isPending}>
                {t(
                  approve.isPending
                    ? "accounting.vietnameseVat.approving"
                    : "accounting.vietnameseVat.approve"
                )}
              </Button>
            </fieldset>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
