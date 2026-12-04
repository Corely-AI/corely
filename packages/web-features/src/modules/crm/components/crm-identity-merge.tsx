import { CrmSelect, CrmSelectItem } from "./crm-select";
import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { normalizeError } from "@corely/api-client";
import {
  IdentityMergeFieldSchema,
  type IdentityMergePreview,
  type IdentityMergeField,
  type PartyDto,
} from "@corely/contracts";
import {
  Button,
  Input,
  Label,
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  LoadingSkeleton,
  Checkbox,
} from "@corely/ui";
import { crmIdentitiesApi } from "@corely/web-shared/lib/crm-identities-api";
import { useCrmIdentityContext } from "../hooks/use-crm-identities";

export function CrmIdentityMerge({ identity }: { identity: PartyDto }) {
  const { t } = useTranslation();
  const { canMerge } = useCrmIdentityContext();
  const [open, setOpen] = useState(false);
  if (!canMerge) {
    return null;
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">{t("crm.merge.review")}</Button>
      </DialogTrigger>
      <DialogContent className="max-w-3xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("crm.merge.review")}</DialogTitle>
          <DialogDescription>{t("crm.merge.help")}</DialogDescription>
        </DialogHeader>
        {open && <MergeReview identity={identity} close={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}
function MergeReview({ identity, close }: { identity: PartyDto; close: () => void }) {
  const { t } = useTranslation();
  const { key } = useCrmIdentityContext();
  const [q, setQ] = useState("");
  const [targetId, setTargetId] = useState("");
  const duplicates = useQuery({
    queryKey: key("duplicates", identity.id),
    queryFn: () => crmIdentitiesApi.duplicates(identity.id),
    meta: { persist: false },
  });
  const targets = useQuery({
    queryKey: key("merge-targets", identity.kind, q),
    queryFn: () => crmIdentitiesApi.list({ kind: identity.kind, q, pageSize: 100 }),
    meta: { persist: false },
  });
  const preview = useQuery({
    queryKey: key("merge-preview", identity.id, targetId),
    queryFn: () => crmIdentitiesApi.previewMerge(identity.id, targetId),
    enabled: !!targetId,
    meta: { persist: false },
  });
  const options = new Map(
    (targets.data?.items ?? [])
      .filter(
        (item) =>
          item.id !== identity.id &&
          !item.roles.some((role) => !["CUSTOMER", "CONTACT", "SUPPLIER"].includes(role))
      )
      .map((item) => [item.id, item.displayName])
  );
  for (const candidate of duplicates.data?.items ?? []) {
    options.set(candidate.id, candidate.displayName);
  }
  if (preview.data) {
    options.set(preview.data.target.id, preview.data.target.values.displayName ?? "");
  }
  return (
    <div className="space-y-4">
      <p>
        {t("crm.merge.source")}: <strong>{identity.displayName}</strong>
      </p>
      <section className="space-y-2" aria-label={t("crm.merge.suggestions")}>
        <h3 className="font-semibold">{t("crm.merge.suggestions")}</h3>
        {duplicates.isPending ? (
          <LoadingSkeleton variant="cards" label={t("common.loading")} />
        ) : duplicates.isError ? (
          <Button onClick={() => void duplicates.refetch()}>{t("common.retry")}</Button>
        ) : duplicates.data.items.length === 0 ? (
          <p className="text-sm">{t("crm.merge.noMatches")}</p>
        ) : (
          <ul className="space-y-2">
            {duplicates.data.items.map((item) => (
              <li key={item.id}>
                <Button variant="outline" onClick={() => setTargetId(item.id)}>
                  {item.displayName}
                </Button>{" "}
                <span className="text-sm">
                  {item.reasons.map((reason) => t("crm.merge.reasons." + reason)).join(", ")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <Label htmlFor="merge-search">{t("crm.merge.search")}</Label>
      <Input id="merge-search" value={q} onChange={(e) => setQ(e.target.value)} />
      <Label htmlFor="merge-target">{t("crm.merge.target")}</Label>
      <CrmSelect
        id="merge-target"
        className="w-full"
        value={targetId}
        onValueChange={(selectedValue) => setTargetId(selectedValue)}
      >
        <CrmSelectItem value="">{t("crm.merge.choose")}</CrmSelectItem>
        {[...options].map(([id, name]) => (
          <CrmSelectItem key={id} value={id}>
            {name}
          </CrmSelectItem>
        ))}
      </CrmSelect>
      {targets.isError && (
        <p role="alert">
          {t("common.error")}{" "}
          <Button onClick={() => void targets.refetch()}>{t("common.retry")}</Button>
        </p>
      )}
      {targetId && preview.isPending && (
        <LoadingSkeleton variant="form" label={t("common.loading")} />
      )}
      {preview.isError && (
        <p role="alert">
          {normalizeError(preview.error).detail}{" "}
          <Button onClick={() => void preview.refetch()}>{t("common.retry")}</Button>
        </p>
      )}
      {preview.data && (
        <MergeExecution
          key={preview.data.token}
          preview={preview.data}
          refresh={() => void preview.refetch()}
          close={close}
        />
      )}
    </div>
  );
}
function MergeExecution({
  preview,
  refresh,
  close,
}: {
  preview: IdentityMergePreview;
  refresh: () => void;
  close: () => void;
}) {
  const { t } = useTranslation();
  const { invalidate } = useCrmIdentityContext();
  const navigate = useNavigate();
  const [choices, setChoices] = useState(preview.defaults);
  const [confirmed, setConfirmed] = useState(false);
  const requests = useRef(new Map<string, string>());
  const merge = useMutation({
    mutationFn: () => {
      const fingerprint = JSON.stringify([preview.token, choices]);
      if (!requests.current.has(fingerprint)) {
        requests.current.set(fingerprint, crypto.randomUUID());
      }
      return crmIdentitiesApi.merge(preview.source.id, {
        targetId: preview.target.id,
        previewToken: preview.token,
        choices,
        confirmed: true,
        idempotencyKey: requests.current.get(fingerprint)!,
      });
    },
    onSuccess: (result) => {
      void invalidate();
      close();
      navigate(
        `/crm/${preview.target.kind === "INDIVIDUAL" ? "contacts" : "companies"}/${result.targetId}`
      );
    },
  });
  const fields = IdentityMergeFieldSchema.options.filter(
    (field) => preview.source.values[field] !== preview.target.values[field]
  );
  return (
    <div className="space-y-4">
      <p>
        {t("crm.merge.retained")}: <strong>{preview.target.values.displayName}</strong>
      </p>
      {preview.blockers.length > 0 && (
        <p role="alert" className="text-destructive">
          {preview.blockers.map((blocker) => t("crm.merge.blockers." + blocker)).join(" ")}
        </p>
      )}
      <fieldset disabled={merge.isPending} className="space-y-3">
        <legend className="font-semibold">{t("crm.merge.fields")}</legend>
        {fields.map((field: IdentityMergeField) => (
          <div key={field} className="space-y-1">
            <Label htmlFor={"merge-" + field}>{t("crm.merge.field." + field)}</Label>
            <CrmSelect
              id={"merge-" + field}
              value={choices[field]}
              onValueChange={(selectedValue) =>
                setChoices({ ...choices, [field]: selectedValue as "source" | "target" })
              }
              className="w-full"
            >
              <CrmSelectItem value="target">
                {t("crm.merge.target")}: {preview.target.values[field] || t("crm.merge.empty")}
              </CrmSelectItem>
              <CrmSelectItem value="source">
                {t("crm.merge.source")}: {preview.source.values[field] || t("crm.merge.empty")}
              </CrmSelectItem>
            </CrmSelect>
          </div>
        ))}
        <label className="flex items-start gap-2 text-sm">
          <Checkbox
            className="mt-1"
            checked={confirmed}
            onCheckedChange={(selectedValue) => setConfirmed(selectedValue === true)}
          />
          {t("crm.merge.confirm")}
        </label>
      </fieldset>
      {merge.isError && (
        <div role="alert">
          <p>{normalizeError(merge.error).detail}</p>
          <Button variant="outline" onClick={refresh}>
            {t("crm.merge.refresh")}
          </Button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={!confirmed || preview.blockers.length > 0 || merge.isPending}
          onClick={() => merge.mutate()}
        >
          {merge.isPending ? t("common.saving") : t("crm.merge.execute")}
        </Button>
        <Button variant="outline" disabled={merge.isPending} onClick={close}>
          {t("common.cancel")}
        </Button>
      </div>
    </div>
  );
}
