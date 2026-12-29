import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { RegisterFields, SheetMappingSchema, type RegisterField } from "@corely/contracts";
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
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { selectSpreadsheet } from "./google-spreadsheet-picker";
import { sheetRegisterClient } from "./sheet-register-client";

const defaults = { approved: "Approved", posted: "Posted", paid: "Paid" };
const inputClass = "min-h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

export function SheetRegisterSettings({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const effective = useEffectivePermissions().data?.permissions;
  const canManage = hasPermission(effective, "settings.integrations.manage");
  const canRead = canManage || hasPermission(effective, "settings.integrations.read");
  const client = useMemo(() => sheetRegisterClient(workspaceId), [workspaceId]);
  const cache = useQueryClient();
  const key = ["sheets-register-settings", workspaceId];
  const proofKey = `corely-sheet-consent:${workspaceId}`;
  const settings = useQuery({
    queryKey: key,
    queryFn: client.settings,
    enabled: canRead,
    retry: false,
  });
  const [bookId, setBookId] = useState("");
  const [tabId, setTabId] = useState<number | null>(null);
  const [row, setRow] = useState("1");
  const [columns, setColumns] = useState<Partial<Record<RegisterField, number | null>>>({});
  const [labels, setLabels] = useState(defaults);
  const [notice, setNotice] = useState("");
  const [book, setBook] = useState<Awaited<ReturnType<typeof client.inspect>> | null>(null);
  const [headers, setHeaders] = useState<Awaited<ReturnType<typeof client.headers>> | null>(null);

  useEffect(() => {
    const mapping = settings.data?.mapping;
    if (mapping) {
      setBookId(mapping.workbookId);
      setTabId(mapping.tabId);
      setRow(String(mapping.headerRow));
      setLabels({
        approved: mapping.labels.approved,
        posted: mapping.labels.posted,
        paid: mapping.labels.paid,
      });
      setColumns(mapping.columns);
    }
  }, [settings.data?.mapping]);

  const complete = useMutation({
    mutationFn: ({ ticket, proof }: { ticket: string; proof: string }) =>
      client.complete(ticket, proof),
    onSuccess: (next) => {
      cache.setQueryData(key, next);
      setNotice(t("sheetRegister.connected"));
    },
  });
  const { mutate: completeConsent } = complete;
  useEffect(() => {
    if (!canManage) return;
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const ticket = hash.get("sheetTicket");
    const result = hash.get("sheetResult");
    if (!ticket && !result) return;
    const proof = sessionStorage.getItem(proofKey);
    sessionStorage.removeItem(proofKey);
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + window.location.search
    );
    if (ticket && proof) completeConsent({ ticket, proof });
    else setNotice(t("sheetRegister.consentFailed"));
  }, [canManage, completeConsent, proofKey, t]);

  const connect = useMutation({
    mutationFn: client.start,
    onSuccess: ({ consentUrl, browserProof }) => {
      if (
        !consentUrl ||
        !browserProof ||
        new URL(consentUrl).origin !== "https://accounts.google.com"
      ) {
        setNotice(t("sheetRegister.consentFailed"));
        return;
      }
      sessionStorage.setItem(proofKey, browserProof);
      window.location.assign(consentUrl);
    },
  });
  const disconnect = useMutation({
    mutationFn: client.disconnect,
    onSuccess: (next) => {
      cache.setQueryData(key, next);
      setNotice(t("sheetRegister.disconnected"));
    },
  });
  const inspect = useMutation({
    mutationFn: client.inspect,
    onSuccess: (next) => {
      setBook(next);
      setTabId((current) =>
        next.tabs.some(({ id }) => id === current) ? current : (next.tabs[0]?.id ?? null)
      );
      setHeaders(null);
    },
  });
  const picker = useMutation({
    mutationFn: async () => selectSpreadsheet(await client.picker()),
    onSuccess: (id) => {
      if (id) {
        setBookId(id);
        inspect.mutate(id);
      }
    },
  });
  const check = useMutation({
    mutationFn: () =>
      client.headers({ workbookId: bookId.trim(), tabId: tabId ?? -1, headerRow: Number(row) }),
    onSuccess: (result) => {
      setHeaders(result);
      setColumns((current) =>
        Object.fromEntries(
          RegisterFields.map((field) => {
            const previous = current[field];
            return [
              field,
              result.headers.some(({ column }) => column === previous) ? previous : null,
            ];
          })
        )
      );
    },
  });
  const chosen = SheetMappingSchema.safeParse({ ...columns, link: columns.link ?? null });
  const save = useMutation({
    mutationFn: () => {
      if (!headers?.headersVersion || tabId === null || !chosen.success)
        throw new Error("Preview the register mapping first.");
      return client.save({
        workbookId: bookId.trim(),
        tabId,
        headerRow: Number(row),
        columns: chosen.data,
        labels,
        expectedVersion: settings.data?.mapping?.version ?? null,
        headersVersion: headers.headersVersion,
      });
    },
    onSuccess: (next) => {
      cache.setQueryData(key, next);
      setNotice(t("sheetRegister.saved"));
    },
  });
  const actions = [connect, complete, disconnect, inspect, picker, check, save];
  const pending = actions.some((action) => action.isPending);
  const error = actions.some((action) => action.isError);
  const configured = settings.data;
  if (!canRead) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("sheetRegister.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {settings.isPending && <LoadingSkeleton variant="form" label={t("common.loading")} />}
        {!configured?.available && configured && <p>{t("sheetRegister.unavailable")}</p>}
        {(settings.isError || error) && (
          <p role="alert" className="text-sm text-destructive">
            {t("sheetRegister.settingsError")}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        {configured?.connection === "connected" && configured.account && (
          <p>{t("sheetRegister.account", { account: configured.account })}</p>
        )}
        {configured?.mapping && (
          <p>
            {t("sheetRegister.destination", {
              workbook: configured.mapping.workbook,
              tab: configured.mapping.tab,
            })}
          </p>
        )}
        {configured?.available && canManage && (
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={pending} onClick={() => connect.mutate()}>
              {t(
                configured.connection === "disconnected"
                  ? "sheetRegister.connect"
                  : "sheetRegister.reconnect"
              )}
            </Button>
            {configured.connection !== "disconnected" && (
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => disconnect.mutate()}
              >
                {t("sheetRegister.disconnect")}
              </Button>
            )}
          </div>
        )}
        {configured?.connection === "connected" && canManage && (
          <fieldset disabled={pending} className="min-w-0 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="sheet-register-workbook">{t("sheetRegister.workbookId")}</Label>
              <Input
                id="sheet-register-workbook"
                value={bookId}
                onChange={(event) => {
                  setBookId(event.target.value);
                  setBook(null);
                  setTabId(null);
                  setHeaders(null);
                }}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={!bookId.trim()}
                  onClick={() => inspect.mutate(bookId.trim())}
                >
                  {t("sheetRegister.loadTabs")}
                </Button>
                {configured.pickerAvailable && (
                  <Button type="button" variant="outline" onClick={() => picker.mutate()}>
                    {t("sheetRegister.choose")}
                  </Button>
                )}
              </div>
            </div>
            {book && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="sheet-register-tab">{t("sheetRegister.tab")}</Label>
                  <select
                    id="sheet-register-tab"
                    className={inputClass}
                    value={tabId ?? ""}
                    onChange={(event) => {
                      setTabId(Number(event.target.value));
                      setHeaders(null);
                    }}
                  >
                    {book.tabs.map((tab) => (
                      <option key={tab.id} value={tab.id}>
                        {tab.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="sheet-register-row">{t("sheetRegister.headerRow")}</Label>
                  <Input
                    id="sheet-register-row"
                    type="number"
                    min={1}
                    max={1000}
                    value={row}
                    onChange={(event) => {
                      setRow(event.target.value);
                      setHeaders(null);
                    }}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={tabId === null || Number(row) < 1}
                  onClick={() => check.mutate()}
                >
                  {t("sheetRegister.loadHeaders")}
                </Button>
              </div>
            )}
            {headers && (
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  {RegisterFields.map((field) => (
                    <div className="space-y-2" key={field}>
                      <Label htmlFor={`register-column-${field}`}>
                        {t(`sheetRegister.fields.${field}`)}
                      </Label>
                      <select
                        id={`register-column-${field}`}
                        className={inputClass}
                        value={columns[field] ?? ""}
                        onChange={(event) =>
                          setColumns((current) => ({
                            ...current,
                            [field]: event.target.value === "" ? null : Number(event.target.value),
                          }))
                        }
                      >
                        <option value="">{t("sheetRegister.unmapped")}</option>
                        {headers.headers.map(({ column, label }) => (
                          <option key={column} value={column}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  {(Object.keys(defaults) as Array<keyof typeof defaults>).map((name) => (
                    <div className="space-y-2" key={name}>
                      <Label htmlFor={`register-status-${name}`}>
                        {t(`sheetRegister.statusLabels.${name}`)}
                      </Label>
                      <Input
                        id={`register-status-${name}`}
                        value={labels[name]}
                        maxLength={60}
                        onChange={(event) =>
                          setLabels((current) => ({ ...current, [name]: event.target.value }))
                        }
                      />
                    </div>
                  ))}
                </div>
                <Button
                  type="button"
                  disabled={!chosen.success || Object.values(labels).some((label) => !label.trim())}
                  onClick={() => save.mutate()}
                >
                  {t("sheetRegister.saveMapping")}
                </Button>
              </div>
            )}
          </fieldset>
        )}
      </CardContent>
    </Card>
  );
}
