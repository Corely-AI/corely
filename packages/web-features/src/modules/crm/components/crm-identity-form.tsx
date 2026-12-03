import { useState, useRef } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { normalizeError } from "@corely/api-client";
import type { PartyDto, PartyKind } from "@corely/contracts";
import { Button, Input, Label, LoadingSkeleton } from "@corely/ui";
import { crmIdentitiesApi } from "@corely/web-shared/lib/crm-identities-api";
import { useCrmIdentityContext } from "../hooks/use-crm-identities";

export function CrmIdentityForm({ kind }: { kind: PartyKind }) {
  const { id } = useParams();
  const { key } = useCrmIdentityContext();
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: key("detail", id),
    queryFn: () => crmIdentitiesApi.get(id!),
    enabled: !!id,
    meta: { persist: false },
  });
  if (id && query.isPending) {
    return <LoadingSkeleton variant="form" label={t("common.loading")} />;
  }
  if (id && (!query.data || query.isError)) {
    return (
      <div className="p-6" role="alert">
        {t("common.error")}
        <Button onClick={() => void query.refetch()}>{t("common.retry")}</Button>
      </div>
    );
  }
  if (query.data && query.data.kind !== kind) {
    return <p className="p-6">{t("crm.directory.notFound")}</p>;
  }
  if (query.data?.mergedIntoPartyId) {
    return (
      <p className="p-6">
        {t("crm.merge.merged")}{" "}
        <Link
          className="underline"
          to={`/crm/${kind === "INDIVIDUAL" ? "contacts" : "companies"}/${query.data.mergedIntoPartyId}`}
        >
          {t("crm.merge.current")}
        </Link>
      </p>
    );
  }
  return <IdentityEditor key={id ?? kind} kind={kind} identity={query.data} />;
}

function IdentityEditor({ kind, identity }: { kind: PartyKind; identity?: PartyDto }) {
  const { t } = useTranslation();
  const { canManage, invalidate } = useCrmIdentityContext();
  const navigate = useNavigate();
  const base = kind === "INDIVIDUAL" ? "/crm/contacts" : "/crm/companies";
  const [name, setName] = useState(identity?.displayName ?? "");
  const [email, setEmail] = useState(identity?.email ?? "");
  const [phone, setPhone] = useState(identity?.phone ?? "");
  const [jobTitle, setJobTitle] = useState(identity?.jobTitle ?? "");
  const [website, setWebsite] = useState(identity?.website ?? "");
  const requests = useRef(new Map<string, string>());
  const save = useMutation({
    mutationFn: async () => {
      if (identity) {
        return crmIdentitiesApi.update(identity.id, {
          displayName: name.trim(),
          email: email.trim() || null,
          phone: phone.trim() || null,
          ...(kind === "INDIVIDUAL"
            ? { jobTitle: jobTitle.trim() || null }
            : { organizationName: name.trim(), website: website.trim() || null }),
        });
      }
      const payload = {
        kind,
        displayName: name.trim(),
        email: email.trim() || undefined,
        phone: phone.trim() || undefined,
        ...(kind === "INDIVIDUAL"
          ? { jobTitle: jobTitle.trim() || undefined }
          : { organizationName: name.trim(), website: website.trim() || undefined }),
      };
      const fingerprint = JSON.stringify(payload);
      if (!requests.current.has(fingerprint)) {
        requests.current.set(fingerprint, crypto.randomUUID());
      }
      return crmIdentitiesApi.create(payload, requests.current.get(fingerprint)!);
    },
    onSuccess: (saved) => {
      void invalidate();
      navigate(`${base}/${saved.id}`);
    },
  });
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-2xl mx-auto space-y-5">
      <h1 className="text-h1">
        {t(
          identity
            ? "crm.directory.edit"
            : kind === "INDIVIDUAL"
              ? "crm.directory.newPerson"
              : "crm.directory.newCompany"
        )}
      </h1>
      <form
        className="space-y-5 rounded-lg border bg-card p-5"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="identity-name">{t("crm.directory.name")}</Label>
          <Input
            id="identity-name"
            autoComplete="name"
            required
            maxLength={200}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="identity-email">{t("crm.directory.email")}</Label>
          <Input
            id="identity-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="identity-phone">{t("crm.directory.phone")}</Label>
          <Input
            id="identity-phone"
            type="tel"
            autoComplete="tel"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
          />
        </div>
        {kind === "INDIVIDUAL" ? (
          <div className="space-y-2">
            <Label htmlFor="identity-job">{t("crm.directory.jobTitle")}</Label>
            <Input
              id="identity-job"
              value={jobTitle}
              onChange={(event) => setJobTitle(event.target.value)}
            />
          </div>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="identity-website">{t("crm.directory.website")}</Label>
            <Input
              id="identity-website"
              type="url"
              value={website}
              onChange={(event) => setWebsite(event.target.value)}
            />
          </div>
        )}
        {save.isError && (
          <p role="alert" className="text-sm">
            {normalizeError(save.error).detail}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-3">
          <Button asChild variant="outline">
            <Link to={identity ? `${base}/${identity.id}` : base}>{t("common.cancel")}</Link>
          </Button>
          <Button
            type="submit"
            disabled={!canManage || !!identity?.archivedAt || save.isPending || !name.trim()}
          >
            {save.isPending ? t("common.saving") : t("common.save")}
          </Button>
        </div>
      </form>
    </div>
  );
}
