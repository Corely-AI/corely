import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { PackageSearch } from "lucide-react";
import { toast } from "sonner";
import {
  Badge,
  Button,
  EmptyState,
  Input,
  Label,
  LoadingSkeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@corely/ui";
import {
  CrudListPageLayout,
  CrudRowActions,
  PageHeader,
  PageLayout,
} from "@corely/web-shared/shared/crud";
import {
  AssetIdentifierSchema,
  EquipmentConditionSchema,
  EquipmentLifecycleStatusSchema,
  type Equipment,
  type EquipmentIdentifierKind,
  type EquipmentList as EquipmentListData,
} from "@corely/contracts";
import type { AssetsClient, EquipmentListFilter } from "./assets-client";
import {
  assetsCopy,
  commandErrorKind,
  formatCivilDate,
  statusOf,
  type AssetsCopy,
} from "./assets-copy";

const selectClass = "h-10 rounded-md border bg-background px-3";

export function warrantyLabel(t: AssetsCopy, equipment: Equipment, locale: string) {
  const { warrantyStartDate: start, warrantyEndDate: end } = equipment;
  return end
    ? `${t.warrantyUntil} ${formatCivilDate(end, locale)}`
    : start
      ? `${t.warrantyFrom} ${formatCivilDate(start, locale)}`
      : t.warrantyNone;
}

export function EquipmentBadges({ t, equipment }: { t: AssetsCopy; equipment: Equipment }) {
  return (
    <div className="flex flex-wrap gap-1">
      <Badge variant={equipment.status === "IN_SERVICE" ? "default" : "secondary"}>
        {t[`status${equipment.status}`]}
      </Badge>
      {equipment.archivedAt && <Badge variant="outline">{t.archived}</Badge>}
    </div>
  );
}

export function EquipmentList({
  client,
  locale = "en",
  basePath = "/equipment",
}: {
  client: AssetsClient;
  locale?: string;
  basePath?: string;
}) {
  const t = assetsCopy(locale);
  const navigate = useNavigate();
  const [filter, setFilter] = useState<EquipmentListFilter>({
    q: "",
    archived: "active",
    status: "",
    condition: "",
    page: 1,
  });
  const [search, setSearch] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [lookupState, setLookupState] = useState<"" | "busy" | "miss" | "error" | "ambiguous">("");
  const lookupRequest = useRef<AbortController>();
  useEffect(() => () => lookupRequest.current?.abort(), [client, basePath]);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<EquipmentListData>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<"denied" | "error" | "">("");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    void client
      .list(filter, controller.signal)
      .then((result) => !controller.signal.aborted && setData(result))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setData(undefined);
          const kind = [401, 403].includes(statusOf(error)) ? "denied" : "error";
          setLoadError(kind);
          toast.error(t[kind]);
        }
      })
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [client, filter, revision, t]);

  const change = (patch: Partial<EquipmentListFilter>) =>
    setFilter((current) => ({ ...current, page: 1, ...patch }));

  async function lookup(kind?: EquipmentIdentifierKind) {
    lookupRequest.current?.abort();
    if (!AssetIdentifierSchema.safeParse(identifier).success) {
      setLookupState("miss");
      return;
    }
    const controller = new AbortController();
    lookupRequest.current = controller;
    setLookupState("busy");
    try {
      const { match } = await client.lookup(identifier.trim(), controller.signal, kind);
      if (controller.signal.aborted) {
        return;
      }
      setLookupState(match ? "" : "miss");
      if (match) {
        navigate(`${basePath}/${match.id}`);
      }
    } catch (error: unknown) {
      if (controller.signal.aborted) {
        return;
      }
      const errorKind = commandErrorKind(error);
      if (errorKind === "ambiguousIdentifier") {
        setLookupState("ambiguous");
        return;
      }
      if (errorKind === "denied") {
        setData(undefined);
        setLoadError("denied");
      }
      setLookupState("error");
      toast.error(t[errorKind]);
    }
  }

  if (loadError === "denied") {
    return (
      <PageLayout>
        <PageHeader title={t.title} />
        <p role="alert">{t.denied}</p>
      </PageLayout>
    );
  }
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const filtered = Boolean(
    filter.q.trim() || filter.archived !== "active" || filter.status || filter.condition
  );
  const empty = data?.items.length === 0;
  const registerEquipment = (
    <Button asChild>
      <Link to={`${basePath}/new`}>{t.newEquipment}</Link>
    </Button>
  );
  return (
    <CrudListPageLayout
      title={t.title}
      subtitle={t.intro}
      primaryAction={
        data?.access.canManage && (!empty || filtered || filter.page > 1) ? registerEquipment : null
      }
      afterHeading={<p className="text-sm text-muted-foreground">{t.registerNote}</p>}
      toolbar={
        <div className="flex w-full flex-col gap-4">
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void lookup();
            }}
          >
            <div className="grid min-w-0 flex-1 gap-1 sm:max-w-xs">
              <Label htmlFor="equipment-lookup">{t.lookup}</Label>
              <Input
                id="equipment-lookup"
                maxLength={64}
                value={identifier}
                onChange={(event) => {
                  lookupRequest.current?.abort();
                  setIdentifier(event.target.value);
                  setLookupState("");
                }}
              />
            </div>
            <Button type="submit" variant="outline" disabled={lookupState === "busy"}>
              {t.lookupAction}
            </Button>
            {lookupState === "ambiguous" && (
              <div className="flex w-full flex-wrap gap-2">
                <p role="status" className="w-full text-sm text-muted-foreground">
                  {t.ambiguousIdentifier}
                </p>
                <Button type="button" variant="outline" onClick={() => void lookup("assetTag")}>
                  {t.lookupByTag}
                </Button>
                <Button type="button" variant="outline" onClick={() => void lookup("serialNumber")}>
                  {t.lookupBySerial}
                </Button>
              </div>
            )}
            {(lookupState === "miss" || lookupState === "error") && (
              <p role="status" className="w-full text-sm text-muted-foreground">
                {lookupState === "miss" ? t.lookupMiss : t.error}
              </p>
            )}
          </form>
          <form
            className="flex flex-wrap items-end gap-3"
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              change({ q: search });
            }}
          >
            <div className="grid min-w-0 flex-1 gap-1 sm:max-w-sm">
              <Label htmlFor="equipment-search">{t.search}</Label>
              <Input
                id="equipment-search"
                type="search"
                maxLength={120}
                placeholder={t.searchPlaceholder}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <Button type="submit" variant="outline">
              {t.search}
            </Button>
            <div className="grid gap-1">
              <Label htmlFor="equipment-archived">{t.archivedFilter}</Label>
              <select
                id="equipment-archived"
                className={selectClass}
                value={filter.archived}
                onChange={(event) =>
                  change({ archived: event.target.value as EquipmentListFilter["archived"] })
                }
              >
                <option value="active">{t.filterActive}</option>
                <option value="archived">{t.filterArchived}</option>
                <option value="all">{t.filterAll}</option>
              </select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="equipment-status-filter">{t.statusFilter}</Label>
              <select
                id="equipment-status-filter"
                className={selectClass}
                value={filter.status}
                onChange={(event) => change({ status: event.target.value })}
              >
                <option value="">{t.any}</option>
                {EquipmentLifecycleStatusSchema.options.map((value) => (
                  <option key={value} value={value}>
                    {t[`status${value}`]}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="equipment-condition-filter">{t.conditionFilter}</Label>
              <select
                id="equipment-condition-filter"
                className={selectClass}
                value={filter.condition}
                onChange={(event) => change({ condition: event.target.value })}
              >
                <option value="">{t.any}</option>
                {EquipmentConditionSchema.options.map((value) => (
                  <option key={value} value={value}>
                    {t[`condition${value}`]}
                  </option>
                ))}
              </select>
            </div>
          </form>
        </div>
      }
    >
      {loading ? (
        <LoadingSkeleton variant="list" label={t.loading} />
      ) : loadError ? (
        <div className="space-y-3 p-6" role="alert">
          <p>{t.error}</p>
          <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
            {t.retry}
          </Button>
        </div>
      ) : empty ? (
        <EmptyState
          icon={PackageSearch}
          title={t.empty}
          description={
            filtered
              ? t.emptyHint
              : data?.access.canManage
                ? t.emptyRegisterHint
                : t.emptyReadOnlyHint
          }
          action={
            filter.page > 1 ? (
              <Button variant="outline" onClick={() => change({ page: filter.page - 1 })}>
                {t.previous}
              </Button>
            ) : filtered ? (
              <Button
                variant="outline"
                onClick={() => {
                  setSearch("");
                  change({ q: "", archived: "active", status: "", condition: "" });
                }}
              >
                {t.clearFilters}
              </Button>
            ) : data?.access.canManage ? (
              registerEquipment
            ) : null
          }
        />
      ) : (
        data && (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  {[
                    t.assetTag,
                    t.name,
                    t.location.replace(/ \([^)]*\)$/, ""),
                    t.condition,
                    t.status,
                    t.warranty,
                  ].map((label) => (
                    <TableHead key={label}>{label}</TableHead>
                  ))}
                  <TableHead>{t.actions}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((equipment) => (
                  <TableRow key={equipment.id}>
                    <TableCell className="font-medium">
                      <Link
                        className="underline-offset-4 hover:underline"
                        to={`${basePath}/${equipment.id}`}
                      >
                        {equipment.assetTag}
                      </Link>
                      {equipment.serialNumber && (
                        <span className="block text-xs font-normal text-muted-foreground">
                          {equipment.serialNumber}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      {equipment.name}
                      {equipment.category && (
                        <span className="block text-xs text-muted-foreground">
                          {equipment.category}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>{equipment.location ?? t.notRecorded}</TableCell>
                    <TableCell>{t[`condition${equipment.condition}`]}</TableCell>
                    <TableCell>
                      <EquipmentBadges t={t} equipment={equipment} />
                    </TableCell>
                    <TableCell>{warrantyLabel(t, equipment, locale)}</TableCell>
                    <TableCell>
                      <CrudRowActions
                        primaryAction={{ label: t.open, href: `${basePath}/${equipment.id}` }}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4 text-sm">
              <span>
                {t.page} {data.page} {t.of} {pages} · {data.total}
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  disabled={data.page <= 1}
                  onClick={() => setFilter({ ...filter, page: filter.page - 1 })}
                >
                  {t.previous}
                </Button>
                <Button
                  variant="outline"
                  disabled={data.page >= pages}
                  onClick={() => setFilter({ ...filter, page: filter.page + 1 })}
                >
                  {t.next}
                </Button>
              </div>
            </div>
          </>
        )
      )}
    </CrudListPageLayout>
  );
}
