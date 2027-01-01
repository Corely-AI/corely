import { useId, useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { keepsTranslationPlaceholders, type CorelyLocale } from "@corely/contracts";
import { Badge, Button, Input, Label, Textarea } from "@corely/ui";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import type { TranslationEntry } from "./use-translation-entries";

const pageSize = 20;
const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

type Filter = "client" | "app" | "open";

interface TranslationEntryListProps {
  locale: CorelyLocale;
  entries: TranslationEntry[];
  onSuggest: (input: { key: string; text: string }) => Promise<unknown>;
  onWithdraw?: (key: string) => Promise<unknown>;
}

const needsWork = ({ state }: TranslationEntry) => state === "missing" || state === "outdated";

export function TranslationEntryList({ entries, ...actions }: TranslationEntryListProps) {
  const copy = useUiCopy("ui.coaching-translations");
  const { t } = useTranslation();
  const id = useId();
  const [filter, setFilter] = useState<Filter>("client");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const matches = useMemo(() => {
    const term = search.trim().toLowerCase();
    return entries.filter(
      (entry) =>
        (filter === "open" ? needsWork(entry) : entry.area === filter) &&
        (!term ||
          [entry.source, entry.current, entry.key].some((text) =>
            text?.toLowerCase().includes(term)
          ))
    );
  }, [entries, filter, search]);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={id + "-filter"}>{copy("show")}</Label>
          <select
            id={id + "-filter"}
            className={selectClass}
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value as Filter);
              setLimit(pageSize);
            }}
          >
            <option value="client">{copy("filter-client")}</option>
            <option value="app">{copy("filter-app")}</option>
            <option value="open">{copy("filter-open")}</option>
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor={id + "-search"}>{copy("search")}</Label>
          <Input
            id={id + "-search"}
            type="search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setLimit(pageSize);
            }}
          />
        </div>
      </div>
      <p role="status" className="text-sm text-muted-foreground">
        {t("ui.coaching-translations.result-count", { number: matches.length })}
      </p>
      {matches.length > 0 && (
        <ul className="divide-y rounded-md border">
          {matches.slice(0, limit).map((entry) => (
            <EntryRow key={entry.key} entry={entry} {...actions} />
          ))}
        </ul>
      )}
      {matches.length > limit && (
        <Button type="button" variant="outline" onClick={() => setLimit(limit + pageSize)}>
          {copy("show-more")}
        </Button>
      )}
    </div>
  );
}

function EntryRow({
  entry,
  locale,
  onSuggest,
  onWithdraw,
}: Omit<TranslationEntryListProps, "entries"> & { entry: TranslationEntry }) {
  const copy = useUiCopy("ui.coaching-translations");
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const suggest = useMutation({
    mutationFn: (text: string) => onSuggest({ key: entry.key, text }),
    onSuccess: () => setDraft(null),
  });
  const withdraw = useMutation({ mutationFn: async () => onWithdraw?.(entry.key) });
  const text = draft?.trim() ?? "";
  const keepsPlaceholders = !text || keepsTranslationPlaceholders(entry.source, text);

  return (
    <li className="space-y-3 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <p lang="en" className="break-words text-sm">
          {entry.source}
        </p>
        <div className="space-y-2">
          <p lang={locale} className="break-words text-sm font-medium">
            {entry.current ?? (
              <span className="font-normal text-muted-foreground">{copy("no-translation")}</span>
            )}
          </p>
          {(entry.state === "approved" || entry.state === "outdated") && (
            <Badge variant={needsWork(entry) ? "outline" : "secondary"}>
              {copy("state-" + entry.state)}
            </Badge>
          )}
        </div>
      </div>
      {draft === null ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label={`${copy("suggest")}: ${entry.source}`}
            onClick={() => {
              suggest.reset();
              setDraft(entry.current ?? "");
            }}
          >
            {copy("suggest")}
          </Button>
          {onWithdraw && (entry.state === "approved" || entry.state === "outdated") && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={`${copy("withdraw")}: ${entry.source}`}
              disabled={withdraw.isPending}
              onClick={() => withdraw.mutate()}
            >
              {copy("withdraw")}
            </Button>
          )}
          {suggest.isSuccess && (
            <p role="status" className="text-sm">
              {copy("suggested")}
            </p>
          )}
          {withdraw.isError && (
            <p role="alert" className="text-sm text-destructive">
              {copy("save-error")}
            </p>
          )}
        </div>
      ) : (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (text && keepsPlaceholders && !suggest.isPending) {
              suggest.mutate(text);
            }
          }}
        >
          <Label htmlFor={id}>{copy("your-translation")}</Label>
          <Textarea
            id={id}
            autoFocus
            lang={locale}
            required
            maxLength={2000}
            rows={2}
            value={draft}
            aria-invalid={!keepsPlaceholders}
            aria-describedby={keepsPlaceholders ? undefined : id + "-error"}
            onChange={(event) => setDraft(event.target.value)}
          />
          {!keepsPlaceholders && (
            <p id={id + "-error"} className="text-sm text-destructive">
              {copy("placeholder-error")}
            </p>
          )}
          {suggest.isError && (
            <p role="alert" className="text-sm text-destructive">
              {copy("save-error")}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              size="sm"
              disabled={suggest.isPending || !text || !keepsPlaceholders || text === entry.current}
            >
              {copy("send-suggestion")}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(null)}>
              {copy("cancel")}
            </Button>
          </div>
        </form>
      )}
    </li>
  );
}
