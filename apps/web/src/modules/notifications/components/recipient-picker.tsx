import { useId, useState } from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button, Checkbox, Input, Label, LoadingSkeleton, Skeleton } from "@corely/ui";
import { MAX_BROADCAST_SELECTED_RECIPIENTS } from "@corely/contracts";
import { cn } from "@/shared/lib/utils";
import { useActiveMembers } from "../hooks/use-notification-broadcasts";

export function RecipientPicker({
  selected,
  onChange,
}: {
  selected: string[];
  onChange: (userIds: string[]) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [search, setSearch] = useState("");
  const members = useActiveMembers();
  const query = search.trim().toLowerCase();
  const people = members.data ?? [];
  const visible = people.filter(({ name, email }) =>
    `${name} ${email}`.toLowerCase().includes(query)
  );
  const names = new Map(people.map((person) => [person.id, person.name]));
  const isFull = selected.length >= MAX_BROADCAST_SELECTED_RECIPIENTS;
  const remove = (userId: string) => onChange(selected.filter((value) => value !== userId));

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={id}>{t("notifications.send.people")}</Label>
        <span className="text-xs tabular-nums text-muted-foreground" aria-live="polite">
          {t("notifications.send.selectedCount", {
            count: selected.length,
            max: MAX_BROADCAST_SELECTED_RECIPIENTS,
          })}
        </span>
      </div>
      <Input
        id={id}
        type="search"
        value={search}
        placeholder={t("notifications.send.searchPeople")}
        onChange={(event) => setSearch(event.target.value)}
        onKeyDown={(event) => {
          // Enter would submit the surrounding form before the selection is finished.
          if (event.key === "Enter") {
            event.preventDefault();
          }
        }}
      />
      <div className="max-h-64 overflow-y-auto rounded-md border border-border">
        {members.isPending ? (
          <LoadingSkeleton label={t("common.loading")} className="space-y-3 p-3">
            {Array.from({ length: 4 }, (_, index) => (
              <Skeleton key={index} className="h-5 w-full" />
            ))}
          </LoadingSkeleton>
        ) : !members.data ? (
          <div role="alert" className="flex items-center justify-between gap-3 p-3">
            <p className="text-sm text-destructive">{t("notifications.send.membersError")}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void members.refetch()}
            >
              {t("common.retry")}
            </Button>
          </div>
        ) : visible.length === 0 ? (
          <p className="p-3 text-sm text-muted-foreground">{t("notifications.send.noMatch")}</p>
        ) : (
          visible.map((person) => {
            const checked = selected.includes(person.id);
            return (
              <label
                key={person.id}
                className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted/50"
              >
                <Checkbox
                  checked={checked}
                  disabled={!checked && isFull}
                  onCheckedChange={() =>
                    checked ? remove(person.id) : onChange([...selected, person.id])
                  }
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{person.name}</span>
                  {person.email && person.email !== person.name && (
                    <span className="block truncate text-xs text-muted-foreground">
                      {person.email}
                    </span>
                  )}
                </span>
              </label>
            );
          })
        )}
      </div>
      {members.data && selected.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {selected.map((userId) => {
            // Someone who left since being selected stays visible, so they can be removed.
            const activeName = names.get(userId);
            const name = activeName ?? t("notifications.send.inactivePerson");
            return (
              <li
                key={userId}
                className={cn(
                  "inline-flex max-w-full items-center gap-1 rounded-full border border-border py-0.5 pl-3 pr-1 text-xs",
                  !activeName && "border-destructive text-destructive"
                )}
              >
                <span className="truncate">{name}</span>
                <button
                  type="button"
                  aria-label={t("notifications.send.remove", { name })}
                  className="flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                  onClick={() => remove(userId)}
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
