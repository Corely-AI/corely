import { useState, useEffect, useRef } from "react";
import { useMutation, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { CrmContactFilterSchema, type PartyDto } from "@corely/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  Label,
  Input,
} from "@corely/ui";
import { crmAudienceApi } from "@corely/web-shared/lib/crm-audience-api";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { useCrmAudience, useRequestKey } from "../hooks/use-crm-audience";
import { CrmSelect } from "./crm-select";

import { bulkLeadTitle } from "../lib/bulk-lead-title";

type Mode = "segment" | "leads";
type Selection = { selected: PartyDto[]; clear: () => void; canTag: boolean };

export function PeopleActions({ selected, clear, canTag }: Selection) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>();
  if (!selected.length) {
    return null;
  }
  return (
    <div className="flex flex-wrap gap-2 items-center border-b bg-muted/40 p-3">
      <strong role="status" className="text-sm mr-auto">
        {t("crm.bulk.selected", { count: selected.length })}
      </strong>
      {canTag && (
        <Button variant="outline" onClick={() => setMode("segment")}>
          {t("crm.bulk.segment")}
        </Button>
      )}
      <Button variant="accent" onClick={() => setMode("leads")}>
        {t("crm.bulk.leads")}
      </Button>
      <Button variant="ghost" onClick={clear}>
        {t("crm.bulk.clear")}
      </Button>
      {mode && (mode === "leads" || canTag) && (
        <ActionDialog selected={selected} mode={mode} close={() => setMode(undefined)} />
      )}
    </div>
  );
}

function ActionDialog({
  selected,
  mode,
  close,
}: {
  selected: PartyDto[];
  mode: Mode;
  close: () => void;
}) {
  const { t } = useTranslation();
  const { key } = useCrmAudience();
  const client = useQueryClient();
  const segment = mode === "segment";
  const segments = useInfiniteQuery({
    queryKey: key("segments", "bulk"),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => crmAudienceApi.assignmentOptions(pageParam),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: segment,
    meta: { persist: false },
  });
  const options = segments.data?.pages.flatMap((page) => page.items) ?? [];
  const [target, setTarget] = useState("");
  const [text, setText] = useState("");
  const name = text.trim();
  const request = useRequestKey();
  const [rows] = useState(() =>
    selected.map((person) => ({ person, idempotencyKey: crypto.randomUUID() }))
  );
  const [done, setDone] = useState<string[]>([]);
  const [failed, setFailed] = useState<string[]>([]);
  const [created, setCreated] = useState("");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const complete = done.length === rows.length;
  const mutation = useMutation({
    mutationFn: async () => {
      let segmentId = created || target;
      if (segment && !segmentId) {
        const result = await crmAudienceApi.createSegment({
          name,
          filter: CrmContactFilterSchema.parse({ tags: [name] }),
          idempotencyKey: request.get(name),
        });
        segmentId = result.id;
        setCreated(segmentId);
      }
      const failures: string[] = [];
      for (const { person: p, idempotencyKey } of rows) {
        if (!mounted.current) {
          break;
        }
        if (done.includes(p.id)) {
          continue;
        }
        try {
          if (segment) {
            await crmAudienceApi.addPerson(segmentId, { personId: p.id, idempotencyKey });
          } else {
            await crmApi.createLead({
              idempotencyKey,
              personId: p.id,
              title: bulkLeadTitle(name, p.displayName),
              source: "MANUAL",
              status: "NEW",
              firstName: p.firstName || p.displayName,
              lastName: p.lastName || undefined,
              email: p.email || undefined,
              phone: p.phone || undefined,
            });
          }
          setDone((prev) => [...prev, p.id]);
        } catch {
          failures.push(p.id);
        }
      }
      return failures;
    },
    onSuccess: async (failures) => {
      setFailed(failures);
      await client.invalidateQueries();
      if (!mounted.current) {
        return;
      }
      if (!failures.length) {
        toast.success(t(segment ? "crm.bulk.added" : "crm.bulk.created", { count: rows.length }));
        close();
      }
    },
  });
  const locked = mutation.isPending || failed.length > 0;
  const valid = segment
    ? !!segments.data &&
      (target ? options.some((s) => s.id === target) : !!name && !name.includes(","))
    : !!name;
  const action = t("crm.bulk." + mode);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !mutation.isPending) {
          close();
        }
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{action}</DialogTitle>
          <DialogDescription>
            {t(segment ? "crm.bulk.tagHelp" : "crm.bulk.leadHelp", { count: rows.length })}
          </DialogDescription>
        </DialogHeader>
        {segment && (
          <>
            <Label htmlFor="bulk-segment">{t("crm.bulk.destination")}</Label>
            <CrmSelect
              id="bulk-segment"
              value={target}
              disabled={locked || !segments.data}
              onValueChange={setTarget}
              options={[
                { value: "", label: t("crm.bulk.new") },
                ...options.map((s) => ({
                  value: s.id,
                  label: s.name + " · " + s.tag,
                })),
              ]}
            />
            {segments.hasNextPage ? (
              <Button
                variant="outline"
                disabled={locked || segments.isFetching}
                onClick={() => void segments.fetchNextPage()}
              >
                {segments.isFetchingNextPage
                  ? t("common.loading")
                  : segments.isFetchNextPageError
                    ? t("common.retry")
                    : t("common.loadMore")}
              </Button>
            ) : (
              segments.isError && (
                <Button onClick={() => void segments.refetch()}>{t("common.retry")}</Button>
              )
            )}
          </>
        )}
        {!target && (
          <div className="space-y-2">
            <Label htmlFor="bulk-name">{t(segment ? "crm.bulk.name" : "crm.bulk.prefix")}</Label>
            <Input
              id="bulk-name"
              value={text}
              disabled={locked}
              maxLength={segment ? 64 : 120}
              onChange={(e) => setText(e.target.value)}
            />
            {segment && <p className="text-sm text-muted-foreground">{t("crm.bulk.tagHint")}</p>}
          </div>
        )}
        <p role="status" className="text-sm">
          {t("crm.bulk.selected", { count: rows.length })} ·{" "}
          {t("crm.bulk.done", { count: done.length })}
        </p>
        <ul className="max-h-52 overflow-auto divide-y rounded-md border text-sm">
          {rows.map(({ person: p }) => (
            <li key={p.id} className="px-3 py-2 break-all">
              {p.displayName}
              {p.email && p.displayName !== p.email ? " · " + p.email : ""}
              {done.includes(p.id) && <span> ✓</span>}
              {failed.includes(p.id) && !done.includes(p.id) && (
                <span className="text-destructive"> · {t("common.error")}</span>
              )}
            </li>
          ))}
        </ul>
        {mutation.isError && <p role="alert">{t("crm.bulk.segmentError")}</p>}
        {!!failed.length && <p role="alert">{t("crm.bulk.failed", { count: failed.length })}</p>}
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={mutation.isPending} onClick={close}>
            {t("common.cancel")}
          </Button>
          <Button
            disabled={!valid || mutation.isPending || complete}
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending ? t("common.saving") : failed.length ? t("common.retry") : action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
