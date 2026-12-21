import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Button, Input, Label, LoadingSkeleton } from "@corely/ui";
import type { LeadDto, PartyDto } from "@corely/contracts";
import { crmIdentitiesApi } from "@corely/web-shared/lib/crm-identities-api";
import { customersApi } from "@corely/web-shared/lib/customers-api";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { normalizeError } from "@corely/api-client";
import { useCrmIdentityContext } from "../hooks/use-crm-identities";

export function useLeadAccess() {
  const { data } = useEffectivePermissions();
  return {
    loading: data === undefined,
    read: hasPermission(data?.permissions, "party.customers.read"),
    edit: hasPermission(data?.permissions, "crm.deals.manage"),
  };
}
export function useSubmissionKey() {
  const last = useRef<{ payload: string; key: string }>();
  return (value: unknown) => {
    const payload = JSON.stringify(value);
    if (last.current?.payload !== payload) {
      last.current = { payload, key: crypto.randomUUID() };
    }
    return last.current.key;
  };
}
function useSearch(value: string) {
  const [term, set] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => set(value.trim()), 300);
    return () => clearTimeout(timer);
  }, [value]);
  return term;
}
type Fields = { title: string; personId: string; companyId: string };
type Snapshot = Pick<LeadDto, "firstName" | "lastName" | "email" | "phone">;
function Picker({
  kind,
  id,
  onPick,
}: {
  kind: PartyDto["kind"];
  id: string;
  onPick: (party: PartyDto | null) => void;
}) {
  const { t } = useTranslation();
  const { key } = useCrmIdentityContext();
  const [search, setSearch] = useState("");
  const q = useSearch(search);
  const list = useQuery({
    queryKey: key("lead-options", kind, q),
    queryFn: () => crmIdentitiesApi.list({ kind, q, pageSize: 50 }),
    enabled: !id && !!q,
    meta: { persist: false },
  });
  const current = useQuery({
    queryKey: key("detail", id),
    queryFn: () => crmIdentitiesApi.get(id),
    enabled: !!id,
    meta: { persist: false },
  });
  const person = kind === "INDIVIDUAL";
  const label = t(person ? "crm.inquiry.person" : "crm.directory.company");
  return (
    <div className="space-y-2 min-w-0">
      <Label htmlFor={"find-" + kind}>{label}</Label>
      {id ? (
        <div className="flex items-center justify-between gap-2">
          {current.data ? (
            <Link
              className="underline break-all"
              to={`/crm/${person ? "contacts" : "companies"}/${id}`}
            >
              {current.data.displayName}
            </Link>
          ) : current.isError ? (
            <Button type="button" variant="outline" onClick={() => void current.refetch()}>
              {t("common.retry")}
            </Button>
          ) : (
            <LoadingSkeleton variant="cards" label={t("common.loading")} />
          )}
          <Button type="button" variant="outline" onClick={() => onPick(null)}>
            {t("crm.inquiry.unlink")}
          </Button>
        </div>
      ) : (
        <>
          <Input
            id={"find-" + kind}
            value={search}
            maxLength={200}
            autoComplete="off"
            placeholder={t("crm.directory.search")}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
              }
            }}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search.trim() &&
            (list.isError ? (
              <Button type="button" onClick={() => void list.refetch()}>
                {t("common.retry")}
              </Button>
            ) : list.isPending || q !== search.trim() ? (
              <p role="status">{t("common.loading")}</p>
            ) : list.data?.items.length ? (
              <div className="max-h-48 overflow-auto rounded-md border divide-y">
                {list.data.items.map((p) => (
                  <button
                    type="button"
                    key={p.id}
                    className="block min-h-11 w-full text-left px-3 py-2 hover:bg-muted focus-visible:bg-muted break-words"
                    onClick={() => {
                      setSearch("");
                      onPick(p);
                    }}
                  >
                    {[p.displayName, p.email ?? p.phone].filter(Boolean).join(" · ")}
                  </button>
                ))}
              </div>
            ) : (
              <p role="status">{t("common.noResults")}</p>
            ))}
        </>
      )}
    </div>
  );
}
export function LeadFields({
  fields,
  onChange,
  snapshot,
  prefill,
  onBusy,
}: {
  fields: Fields;
  onChange: (patch: Partial<Fields>) => void;
  snapshot: Snapshot;
  prefill?: (party: PartyDto) => void;
  onBusy?: (busy: boolean) => void;
}) {
  const { t } = useTranslation();
  const { key, canManage, invalidate } = useCrmIdentityContext();
  const { read } = useLeadAccess();
  const email = useSearch(snapshot.email ?? "").toLowerCase();
  const phone = useSearch(snapshot.phone ?? "");
  const terms = [email, phone].filter((s) => s.length >= 4 && s.length <= 200);
  const matches = useQuery({
    queryKey: key("lead-suggestions", email, phone),
    enabled: read && !fields.personId && terms.length > 0,
    meta: { persist: false },
    queryFn: async () => {
      const groups = await Promise.all(
        terms.flatMap((q) =>
          (["CUSTOMER", "CONTACT"] as const).map((role) =>
            customersApi.searchCustomers({ q, role, pageSize: 100 })
          )
        )
      );
      const people = groups
        .flatMap((g) => g.customers)
        .filter(
          (p) =>
            p.kind === "INDIVIDUAL" &&
            ((email && p.email?.trim().toLowerCase() === email) ||
              (phone && p.phone?.trim() === phone))
        );
      return [...new Map(people.map((p) => [p.id, p])).values()];
    },
  });
  const pick = (p: PartyDto | null) => {
    onChange({ personId: p?.id ?? "" });
    if (p) {
      prefill?.(p);
    }
  };
  const name = [snapshot.firstName, snapshot.lastName].filter(Boolean).join(" ").trim();
  const requestKey = useSubmissionKey();
  const inline = useMutation({
    mutationFn: async (id?: string) => {
      if (id) {
        return crmIdentitiesApi.get(id);
      }
      const payload = {
        kind: "INDIVIDUAL" as const,
        displayName: name,
        firstName: snapshot.firstName || undefined,
        lastName: snapshot.lastName || undefined,
        email: snapshot.email || undefined,
        phone: snapshot.phone || undefined,
      };
      return crmIdentitiesApi.create(payload, requestKey(payload));
    },
    onMutate: () => onBusy?.(true),
    onSettled: () => onBusy?.(false),
    onSuccess: (p) => {
      pick(p);
      void invalidate();
    },
  });
  return (
    <fieldset disabled={inline.isPending} className="space-y-4 min-w-0">
      <div className="space-y-2">
        <Label htmlFor="lead-title">{t("crm.inquiry.title")}</Label>
        <Input
          id="lead-title"
          maxLength={200}
          value={fields.title}
          onChange={(e) => onChange({ title: e.target.value })}
        />
      </div>
      {read && (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Picker kind="INDIVIDUAL" id={fields.personId} onPick={pick} />
            <Picker
              kind="ORGANIZATION"
              id={fields.companyId}
              onPick={(p) => {
                onChange({ companyId: p?.id ?? "" });
                if (p) {
                  prefill?.(p);
                }
              }}
            />
          </div>
          {!fields.personId && (
            <div className="flex flex-wrap gap-2 items-center">
              {matches.isError && <span role="alert">{t("crm.conversion.matchFailed")}</span>}
              {!!matches.data?.length && <span>{t("crm.inquiry.matches")}</span>}
              {matches.data?.map((p) => (
                <Button
                  type="button"
                  variant="outline"
                  key={p.id}
                  onClick={() => inline.mutate(p.id)}
                >
                  {p.displayName} · {p.email || p.phone}
                </Button>
              ))}
              {canManage && name && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={
                    matches.isFetching ||
                    email !== (snapshot.email ?? "").trim().toLowerCase() ||
                    phone !== (snapshot.phone ?? "").trim()
                  }
                  onClick={() => inline.mutate(undefined)}
                >
                  {t("crm.inquiry.create", { name })}
                </Button>
              )}
              {inline.isError && <p role="alert">{normalizeError(inline.error).detail}</p>}
            </div>
          )}
        </>
      )}
    </fieldset>
  );
}
export function LeadEditor({
  lead,
  onDirty,
}: {
  lead: LeadDto;
  onDirty?: (value: boolean) => void;
}) {
  const { read, edit } = useLeadAccess();
  const { invalidate } = useCrmIdentityContext();
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ base: LeadDto; fields: Fields } | null>(null);
  const base = draft?.base ?? lead;
  const fields = draft?.fields ?? {
    title: lead.title ?? "",
    personId: lead.personId ?? "",
    companyId: lead.companyId ?? "",
  };
  const requestKey = useSubmissionKey();
  const save = useMutation({
    mutationFn: () => {
      const payload = {
        title: fields.title.trim() || null,
        ...(fields.personId !== (base.personId ?? "") && { personId: fields.personId || null }),
        ...(fields.companyId !== (base.companyId ?? "") && { companyId: fields.companyId || null }),
        linkVersion: base.linkVersion ?? 0,
      };
      return crmApi.updateLeadLinks(lead.id, { ...payload, idempotencyKey: requestKey(payload) });
    },
    onSuccess: async () => {
      await invalidate();
      setDraft(null);
    },
  });
  const dirty = draft !== null;
  useEffect(() => {
    onDirty?.(dirty || busy || save.isPending);
    return () => onDirty?.(false);
  }, [dirty, busy, save.isPending, onDirty]);
  if (!read || lead.status === "CONVERTED") {
    return null;
  }
  if (!edit || lead.status === "DISQUALIFIED") {
    return (
      <div className="flex gap-4">
        {lead.personId && (
          <Link className="underline" to={`/crm/contacts/${lead.personId}`}>
            {t("crm.inquiry.person")}
          </Link>
        )}
        {lead.companyId && (
          <Link className="underline" to={`/crm/companies/${lead.companyId}`}>
            {t("crm.directory.company")}
          </Link>
        )}
      </div>
    );
  }
  return (
    <fieldset disabled={save.isPending} className="rounded-lg border bg-card p-5 space-y-4 min-w-0">
      <LeadFields
        fields={fields}
        snapshot={base}
        onChange={(patch) => {
          const next = { ...fields, ...patch };
          const clean =
            next.title === (base.title ?? "") &&
            next.personId === (base.personId ?? "") &&
            next.companyId === (base.companyId ?? "");
          setDraft(clean ? null : { base, fields: next });
        }}
        onBusy={setBusy}
      />
      <Button disabled={busy || save.isPending || !dirty} onClick={() => save.mutate()}>
        {t("common.save")}
      </Button>
      {save.isError && <p role="alert">{normalizeError(save.error).detail}</p>}
    </fieldset>
  );
}
