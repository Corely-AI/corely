import { CrmOutreachLink } from "./crm-outreach-link";
import { CrmSalesHistory } from "./crm-sales-history";
import { CrmCustomFields } from "./crm-custom-fields";
import { CrmSelect, CrmSelectItem } from "./crm-select";
import { useRef, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { normalizeError } from "@corely/api-client";
import {
  PartyEmploymentSchema,
  type PartyDto,
  type PartyEmployment,
  type PartyKind,
} from "@corely/contracts";
import { CrmIdentityMerge } from "./crm-identity-merge";
import { CrmPartyTimeline } from "./crm-party-timeline";
import { CrmCoachingHistory } from "./crm-coaching-history";
import { CrmEmailPermissionCard } from "./crm-email-permission";
import {
  Button,
  Input,
  Label,
  LoadingSkeleton,
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import { crmIdentitiesApi } from "@corely/web-shared/lib/crm-identities-api";
import { useCrmIdentityContext } from "../hooks/use-crm-identities";

export function CrmIdentityDetail({ kind }: { kind: PartyKind }) {
  const { id = "" } = useParams();
  const [archiveOpen, setArchiveOpen] = useState(false);
  const archiveTrigger = useRef<HTMLButtonElement>(null);
  const { t } = useTranslation();
  const { key, canManage, invalidate } = useCrmIdentityContext();
  const base = kind === "INDIVIDUAL" ? "/crm/contacts" : "/crm/companies";
  const query = useQuery({
    queryKey: key("detail", id),
    queryFn: () => crmIdentitiesApi.get(id),
    meta: { persist: false },
  });
  const archive = useMutation({
    mutationFn: () => crmIdentitiesApi.archive(id, !!query.data?.archivedAt),
    onSuccess: () => {
      setArchiveOpen(false);
      void invalidate();
    },
  });
  if (query.isPending) {
    return (
      <PageLayout>
        <LoadingSkeleton variant="detail" withHeading label={t("common.loading")} />
      </PageLayout>
    );
  }
  if (query.isError && normalizeError(query.error).status === 404) {
    return <PageLayout>{t("crm.directory.notFound")}</PageLayout>;
  }
  if (query.isError) {
    return (
      <PageLayout role="alert">
        <p>{t("common.error")}</p>
        <Button onClick={() => void query.refetch()}>{t("common.retry")}</Button>
      </PageLayout>
    );
  }
  const identity = query.data;
  if (
    kind === "INDIVIDUAL" &&
    identity?.kind === "ORGANIZATION" &&
    identity.roles.includes("CONTACT")
  ) {
    return <Navigate to={`/crm/companies/${encodeURIComponent(identity.id)}`} replace />;
  }
  if (!identity || identity.kind !== kind) {
    return <PageLayout>{t("crm.directory.notFound")}</PageLayout>;
  }
  const fields = [
    [t("crm.directory.email"), identity.email],
    [t("crm.directory.phone"), identity.phone],
    [t("crm.directory.jobTitle"), identity.jobTitle],
    [t("crm.directory.website"), identity.website],
  ].filter(([, value]) => value);
  return (
    <PageLayout>
      <AlertDialog
        open={archiveOpen}
        onOpenChange={(open) => {
          if (!archive.isPending) {
            setArchiveOpen(open);
          }
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            archiveTrigger.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{t("crm.directory.archive")}</AlertDialogTitle>
            <AlertDialogDescription>{t("crm.directory.archiveConfirm")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={archive.isPending}>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={archive.isPending}
              onClick={(event) => {
                event.preventDefault();
                archive.mutate();
              }}
            >
              {t(archive.isPending ? "common.saving" : "crm.directory.archive")}
            </AlertDialogAction>
          </AlertDialogFooter>
          {archive.isError && <p role="alert">{normalizeError(archive.error).detail}</p>}
        </AlertDialogContent>
      </AlertDialog>
      <PageHeader
        title={identity.displayName}
        back={{
          to: base,
          label: t(kind === "INDIVIDUAL" ? "crm.directory.people" : "crm.directory.companies"),
        }}
        actions={
          !identity.mergedIntoPartyId && (
            <>
              {kind === "INDIVIDUAL" && !identity.archivedAt && (
                <CrmOutreachLink target={{ type: "party", id }} email={identity.email} />
              )}
              {canManage && (
                <>
                  {!identity.archivedAt && (
                    <Button asChild variant="outline">
                      <Link to={`${base}/${id}/edit`}>{t("crm.directory.edit")}</Link>
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    disabled={archive.isPending}
                    ref={archiveTrigger}
                    onClick={() => {
                      if (identity.archivedAt) {
                        archive.mutate();
                      } else {
                        setArchiveOpen(true);
                      }
                    }}
                  >
                    {t(identity.archivedAt ? "crm.directory.restore" : "crm.directory.archive")}
                  </Button>
                </>
              )}
            </>
          )
        }
      />
      {identity.mergedIntoPartyId && (
        <p role="status" className="rounded-lg border p-4">
          {t("crm.merge.merged")}{" "}
          <Link className="underline" to={`${base}/${identity.mergedIntoPartyId}`}>
            {t("crm.merge.current")}
          </Link>
        </p>
      )}
      {!identity.archivedAt && <CrmIdentityMerge identity={identity} />}
      {identity.archivedAt && (
        <p className="text-sm text-muted-foreground">{t("common.archived")}</p>
      )}
      {fields.length > 0 && (
        <dl className="grid gap-4 sm:grid-cols-2 rounded-lg border bg-card p-5">
          {fields.map(([label, value]) => (
            <div key={label}>
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="break-words">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {archive.isError && <p role="alert">{normalizeError(archive.error).detail}</p>}
      {!identity.archivedAt && !identity.mergedIntoPartyId && (
        <CrmCustomFields target={{ type: kind === "INDIVIDUAL" ? "PEOPLE" : "COMPANIES", id }} />
      )}
      {kind === "INDIVIDUAL" && (
        <CrmEmailPermissionCard
          key={id}
          partyId={id}
          disabled={!!identity.archivedAt || !!identity.mergedIntoPartyId}
        />
      )}
      {kind === "INDIVIDUAL" && <CrmCoachingHistory key={`coaching-${id}`} clientPartyId={id} />}
      <CrmSalesHistory id={id} active={!identity.archivedAt && !identity.mergedIntoPartyId} />
      <CrmPartyTimeline partyId={id} />
      {kind === "INDIVIDUAL" && (
        <CompanyEditor
          key={JSON.stringify(key("company-editor", id))}
          personId={id}
          disabled={!canManage || !!identity.archivedAt || !!identity.mergedIntoPartyId}
        />
      )}
    </PageLayout>
  );
}

type CompanyOption = Pick<PartyDto, "id" | "displayName" | "archivedAt">;

function CompanyEditor({ personId, disabled }: { personId: string; disabled: boolean }) {
  const { t } = useTranslation();
  const { key, invalidate } = useCrmIdentityContext();
  const [q, setQ] = useState("");
  const [selection, setSelection] = useState<{
    company: CompanyOption | null;
    expectedCompanyIds: string[];
  }>();
  const selected = selection?.company;
  const request = useRef<PartyEmployment>();
  const requestKey = JSON.stringify(key("company-command", personId));
  const [pendingRetry, setPendingRetry] = useState<PartyEmployment | undefined>(() => {
    try {
      const result = PartyEmploymentSchema.safeParse(
        JSON.parse(sessionStorage.getItem(requestKey) ?? "null")
      );
      return result.success ? result.data : undefined;
    } catch {
      return undefined;
    }
  });
  function clearRequest() {
    request.current = undefined;
    setPendingRetry(undefined);
    try {
      sessionStorage.removeItem(requestKey);
    } catch {
      // The command is already cleared in memory.
    }
  }
  const current = useQuery({
    queryKey: key("company", personId),
    queryFn: () => crmIdentitiesApi.company(personId),
    meta: { persist: false },
  });
  const companies = useQuery({
    queryKey: key("company-options", q),
    queryFn: () => crmIdentitiesApi.list({ kind: "ORGANIZATION", q, pageSize: 100 }),
    meta: { persist: false },
    enabled: !disabled,
  });
  const save = useMutation({
    mutationFn: (command: PartyEmployment) => {
      setPendingRetry(command);
      try {
        sessionStorage.setItem(requestKey, JSON.stringify(command));
      } catch {
        // Keep the command in memory while this screen is mounted.
      }
      return crmIdentitiesApi.setCompany(personId, command);
    },
    onSuccess: async () => {
      clearRequest();
      await invalidate();
      setSelection(undefined);
    },
    onError: async (error) => {
      if (normalizeError(error).status === 409) {
        clearRequest();
        await invalidate();
        setSelection(undefined);
      }
    },
  });
  function saveSelection() {
    if (!selection || save.isPending) {
      return;
    }
    request.current ??= {
      companyId: selection.company?.id ?? null,
      idempotencyKey: crypto.randomUUID(),
      expectedCompanyIds: selection.expectedCompanyIds,
    };
    save.mutate(request.current);
  }
  const value =
    selected === undefined ? (current.data?.companies[0]?.id ?? "") : (selected?.id ?? "");
  const options = new Map<string, CompanyOption>();
  if (selected) {
    options.set(selected.id, selected);
  }
  for (const company of current.data?.companies ?? []) {
    options.set(company.id, company);
  }
  for (const company of companies.data?.items ?? []) {
    options.set(company.id, company);
  }
  return (
    <section className="rounded-lg border bg-card p-5 space-y-4">
      <h2 className="text-lg font-semibold">{t("crm.directory.company")}</h2>
      {current.isPending ? (
        <LoadingSkeleton variant="cards" label={t("common.loading")} />
      ) : current.isError ? (
        <div role="alert" className="space-y-2">
          <p>{t("common.error")}</p>
          <Button variant="outline" onClick={() => void current.refetch()}>
            {t("common.retry")}
          </Button>
        </div>
      ) : (
        <>
          {current.data?.companies.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("crm.directory.noCompany")}</p>
          )}
          <ul className="space-y-2">
            {current.data?.companies.map((company) => (
              <li key={company.id}>
                <Link to={`/crm/companies/${company.id}`} className="underline">
                  {company.displayName}
                </Link>
                {company.archivedAt && <span className="ml-2 text-sm">{t("common.archived")}</span>}
              </li>
            ))}
          </ul>
          {!disabled && (
            <div className="space-y-3">
              <Input
                aria-label={t("crm.directory.searchCompanies")}
                placeholder={t("crm.directory.searchCompanies")}
                value={q}
                onChange={(event) => setQ(event.target.value)}
              />
              <p className="text-sm text-muted-foreground">{t("crm.directory.companyHelp")}</p>
              <Label htmlFor="person-company">{t("crm.directory.company")}</Label>
              <CrmSelect
                id="person-company"
                className="w-full"
                value={value}
                disabled={save.isPending}
                onValueChange={(selectedValue) => {
                  request.current = undefined;
                  setSelection({
                    company: options.get(selectedValue) ?? null,
                    expectedCompanyIds: current.data?.companies.map(({ id }) => id) ?? [],
                  });
                }}
              >
                <CrmSelectItem value="">{t("crm.directory.noCompany")}</CrmSelectItem>
                {[...options.values()].map((company) => (
                  <CrmSelectItem
                    key={company.id}
                    value={company.id}
                    disabled={!!company.archivedAt}
                  >
                    {company.displayName}
                  </CrmSelectItem>
                ))}
              </CrmSelect>
              {companies.isError && (
                <div role="alert" className="space-y-2">
                  <p>{t("common.error")}</p>
                  <Button variant="outline" onClick={() => void companies.refetch()}>
                    {t("common.retry")}
                  </Button>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Button disabled={selected === undefined || save.isPending} onClick={saveSelection}>
                  {save.isPending ? t("common.saving") : t("common.save")}
                </Button>
                {selected === undefined && pendingRetry && (
                  <Button
                    variant="outline"
                    disabled={save.isPending}
                    onClick={() => save.mutate(pendingRetry)}
                  >
                    {t("crm.directory.retryCompanySave")}
                  </Button>
                )}
              </div>
            </div>
          )}
        </>
      )}
      {save.isError && <p role="alert">{normalizeError(save.error).detail}</p>}
    </section>
  );
}
