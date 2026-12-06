import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Users } from "lucide-react";
import type { SetTimeStaffLink, TimeSourceView } from "@corely/contracts";
import {
  Alert,
  AlertDescription,
  Card,
  CardContent,
  EmptyState,
  Label,
  LoadingSkeleton,
} from "@corely/ui";
import { selectClass } from "./correction-dialog";
import { useTimeCommand, useWorkingTimeScope } from "./use-working-time";
import { statusOf, syncErrorKey } from "./working-time-format";

/**
 * Explicit staff to Clockify user links. Nothing is matched automatically; a manager picks the
 * provider user for each staff member, and each provider user can be linked to one staff only.
 */
export function TimeSourceLinks({ view }: { view: TimeSourceView }) {
  const { t } = useTranslation();
  const scope = useWorkingTimeScope();
  const connected = Boolean(view.connection?.hasSecret);
  const users = useQuery({
    queryKey: [...scope.queryKey, "provider-users"],
    queryFn: ({ signal }) => scope.requireClient().providerUsers(signal),
    enabled: Boolean(scope.client) && connected,
    retry: false,
    meta: { persist: false },
  });
  const command = useTimeCommand(
    (input: { staffId: string; body: SetTimeStaffLink }, key: string) =>
      scope.requireClient().setLink(input.staffId, input.body, key),
    scope.queryKey
  );
  const items = users.data?.items ?? [];
  const linkedTo = new Map(
    view.staff.flatMap((member) =>
      member.link ? [[member.link.providerUserId, member.staffId] as const] : []
    )
  );
  const change = (staffId: string, providerUserId: string) => {
    const user = items.find((item) => item.id === providerUserId);
    command.mutate({
      staffId,
      body: providerUserId
        ? { providerUserId, providerUserName: user?.name ?? null }
        : { providerUserId: null, providerUserName: null },
    });
  };

  return (
    <section className="space-y-3" aria-labelledby="time-links-heading">
      <div>
        <h2 id="time-links-heading" className="text-lg font-semibold">
          {t("workingTime.linksTitle")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("workingTime.linksHint")}</p>
      </div>
      {!connected && (
        <p className="text-sm text-muted-foreground">{t("workingTime.linksNeedConnection")}</p>
      )}
      {connected && users.isPending && (
        <LoadingSkeleton label={t("workingTime.loading")} variant="form" />
      )}
      {connected && (users.data?.error || users.isError) && (
        <Alert variant="destructive">
          <AlertDescription>
            {users.data?.error
              ? t(syncErrorKey(users.data.error))
              : t("workingTime.providerUsersFailed")}
          </AlertDescription>
        </Alert>
      )}
      {command.error && (
        <Alert variant="destructive">
          <AlertDescription>
            {t(
              statusOf(command.error) === 409
                ? "workingTime.linkConflict"
                : "workingTime.saveFailed"
            )}
          </AlertDescription>
        </Alert>
      )}
      {view.staff.length === 0 ? (
        <EmptyState
          icon={Users}
          title={t("workingTime.noStaffTitle")}
          description={t("workingTime.noStaff")}
        />
      ) : (
        <Card>
          <CardContent className="divide-y divide-border p-0">
            {view.staff.map((member) => {
              const current = member.link?.providerUserId ?? "";
              const known = items.some((item) => item.id === current);
              const id = `time-link-${member.staffId}`;
              return (
                <div
                  key={member.staffId}
                  className="grid gap-2 p-4 sm:grid-cols-[1fr_minmax(0,18rem)] sm:items-center"
                >
                  <Label htmlFor={id} className="font-medium">
                    {member.displayName}
                  </Label>
                  <select
                    id={id}
                    className={selectClass}
                    value={current}
                    disabled={!connected || command.isPending || (users.isPending && !current)}
                    onChange={(event) => change(member.staffId, event.target.value)}
                  >
                    <option value="">{t("workingTime.notLinked")}</option>
                    {current && !known && (
                      <option value={current}>{member.link?.providerUserName ?? current}</option>
                    )}
                    {items.map((item) => {
                      const owner = linkedTo.get(item.id);
                      return (
                        <option
                          key={item.id}
                          value={item.id}
                          disabled={Boolean(owner && owner !== member.staffId)}
                        >
                          {item.email ? `${item.name} (${item.email})` : item.name}
                        </option>
                      );
                    })}
                  </select>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}
    </section>
  );
}
