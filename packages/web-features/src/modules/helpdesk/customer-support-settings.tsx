import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Input, Label, LoadingSkeleton } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import type { CustomerSupportSettings } from "@corely/contracts";
import {
  customerSupportKeys,
  customerSupportPath,
  privateCustomerQuery,
} from "./customer-support-client";
import { customerProposalCopy } from "./customer-support-proposal";
import { supportNoticeCopy } from "./customer-support-notice-copy";
import { CustomerSupportInsightSettingsPanel } from "./customer-support-insight-settings-panel";
import { customerSupportCopy, customerSupportStatusCopy } from "./customer-support-copy";
import type { CustomerSupportViewProps } from "./customer-support-page";
import { fill } from "./helpdesk-copy";
import { useSupportMembers } from "./helpdesk-queries";
import { isDenied, selectClass } from "./ticket-list-shared";

export function CustomerSupportSettingsView({
  client,
  scope,
  locale,
  loadMembers,
}: CustomerSupportViewProps) {
  const c = customerSupportCopy(locale);
  const t = customerSupportStatusCopy(locale);
  const notices = supportNoticeCopy(locale);
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Partial<CustomerSupportSettings>>({});
  const [saved, setSaved] = useState(false);
  const settings = useQuery({
    ...privateCustomerQuery,
    queryKey: customerSupportKeys.settings(scope),
    queryFn: ({ signal }) => client.settings(signal),
  });
  const members = useSupportMembers(scope, loadMembers, settings.isSuccess);
  const websites = useQuery({
    ...privateCustomerQuery,
    queryKey: [...customerSupportKeys.settings(scope), "websites"],
    queryFn: ({ signal }) => client.websites(signal),
    enabled: settings.isSuccess,
  });
  const healthKey = [...customerSupportKeys.settings(scope), "notification-health"];
  const health = useQuery({
    ...privateCustomerQuery,
    queryKey: healthKey,
    queryFn: ({ signal }) => client.notificationHealth(signal),
    enabled: settings.isSuccess,
  });
  const save = useMutation({
    mutationFn: client.saveSettings,
    onSuccess: async (result) => {
      queryClient.setQueryData(customerSupportKeys.settings(scope), result);
      setDraft({});
      setSaved(true);
      await queryClient.invalidateQueries({ queryKey: customerSupportKeys.access(scope) });
      await queryClient.invalidateQueries({ queryKey: customerSupportKeys.lists(scope) });
      await queryClient.invalidateQueries({ queryKey: customerSupportKeys.reviews(scope) });
      await queryClient.invalidateQueries({ queryKey: healthKey });
    },
    onError: (error) => {
      if (isDenied(error)) {
        void queryClient.invalidateQueries({ queryKey: customerSupportKeys.access(scope) });
      }
    },
  });
  const data = settings.data && { ...settings.data, ...draft };
  const notificationSettings = data?.notifications ?? {
    enabled: false,
    digestTime: "09:00",
    timeZone: "UTC",
  };

  function update(patch: Partial<CustomerSupportSettings>) {
    setSaved(false);
    save.reset();
    setDraft((current) => ({ ...current, ...patch }));
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (data && !save.isPending) {
      save.mutate(data);
    }
  }

  return (
    <PageLayout>
      <PageHeader
        title={c.settings}
        subtitle={c.settingsIntro}
        back={{ label: c.queue, to: customerSupportPath }}
      />
      {settings.isPending && <LoadingSkeleton variant="form" label={t.loading} />}
      {settings.isError && (
        <div className="space-y-3" role="alert">
          <p>{isDenied(settings.error) ? t.denied : t.loadFailed}</p>
          <Button variant="outline" onClick={() => void settings.refetch()}>
            {t.retry}
          </Button>
        </div>
      )}
      {!settings.isError && data && (
        <form className="rounded-lg border bg-card p-4 sm:p-6" onSubmit={submit}>
          <fieldset className="grid max-w-xl gap-5" disabled={save.isPending}>
            <label className="flex min-h-10 items-center gap-2 text-sm font-medium">
              <input
                className="size-4"
                type="checkbox"
                checked={data.enabled}
                onChange={(event) => update({ enabled: event.target.checked })}
              />
              {c.enable}
            </label>
            <label className="flex min-h-10 items-center gap-2 text-sm font-medium">
              <input
                className="size-4"
                type="checkbox"
                checked={data.replyProposalsEnabled ?? false}
                onChange={(event) => update({ replyProposalsEnabled: event.currentTarget.checked })}
              />
              {customerProposalCopy(locale).enabled}
            </label>
            <div className="grid gap-1">
              <Label htmlFor="customer-response-target">{c.firstResponseHours}</Label>
              <Input
                className="max-w-40"
                id="customer-response-target"
                type="number"
                required
                min={1}
                max={720}
                value={Number.isNaN(data.responseTargetHours) ? "" : data.responseTargetHours}
                onChange={(event) => update({ responseTargetHours: event.target.valueAsNumber })}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="customer-reviewers">{c.reviewers}</Label>
              <Link className="text-sm text-primary hover:underline" to="/settings/roles">
                {c.configureFromRoles}
              </Link>
              <ul className="space-y-2">
                {data.reviewerUserIds.map((id) => {
                  const name =
                    members.data?.find((member) => member.userId === id)?.name ??
                    c.unavailableMember;
                  return (
                    <li
                      key={id}
                      className="flex flex-wrap items-center justify-between gap-2 text-sm"
                    >
                      <span className="break-all">{name}</span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={fill(c.removeReviewer, { name })}
                        onClick={() =>
                          update({
                            reviewerUserIds: data.reviewerUserIds.filter((value) => value !== id),
                          })
                        }
                      >
                        {t.remove}
                      </Button>
                    </li>
                  );
                })}
              </ul>
              <select
                id="customer-reviewers"
                className={selectClass}
                value=""
                disabled={!members.isSuccess || data.reviewerUserIds.length >= 25}
                onChange={(event) => {
                  const id = event.target.value;
                  if (id) {
                    update({ reviewerUserIds: [...data.reviewerUserIds, id] });
                  }
                }}
              >
                <option value="">{c.chooseReviewer}</option>
                {members.data
                  ?.filter((member) => !data.reviewerUserIds.includes(member.userId))
                  .map((member) => (
                    <option key={member.userId} value={member.userId}>
                      {member.name}
                    </option>
                  ))}
              </select>
              {members.isError && <p role="status">{t.loadFailed}</p>}
            </div>
            <label className="flex min-h-10 items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4"
                checked={data.websiteChatEnabled ?? false}
                onChange={(event) => update({ websiteChatEnabled: event.currentTarget.checked })}
              />
              {c.websiteChat}
            </label>
            {data.websiteChatEnabled && (
              <div className="grid gap-2">
                <Label htmlFor="support-chat-site">{c.websiteForChat}</Label>
                <select
                  className={selectClass}
                  id="support-chat-site"
                  required
                  value={data.websiteChatSiteId ?? ""}
                  onChange={(event) =>
                    update({ websiteChatSiteId: event.currentTarget.value || null })
                  }
                >
                  <option value="">{c.chooseWebsite}</option>
                  {data.websiteChatSiteId &&
                    !websites.data?.items.some(({ id }) => id === data.websiteChatSiteId) && (
                      <option value={data.websiteChatSiteId}>{data.websiteChatSiteId}</option>
                    )}
                  {websites.data?.items.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
                {websites.isError && <p role="status">{t.loadFailed}</p>}
              </div>
            )}
            <fieldset className="grid gap-3 rounded-md border p-3">
              <legend className="px-1 text-sm font-medium">{notices.title}</legend>
              <label className="flex min-h-10 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={notificationSettings.enabled}
                  onChange={(event) =>
                    update({
                      notifications: {
                        ...notificationSettings,
                        enabled: event.currentTarget.checked,
                      },
                    })
                  }
                />
                {notices.enable}
              </label>
              {notificationSettings.enabled && (
                <>
                  <div className="grid gap-1">
                    <Label htmlFor="customer-digest-time">{notices.digestTime}</Label>
                    <Input
                      id="customer-digest-time"
                      className="max-w-40"
                      type="time"
                      required
                      value={notificationSettings.digestTime}
                      onChange={(event) =>
                        update({
                          notifications: {
                            ...notificationSettings,
                            digestTime: event.currentTarget.value,
                          },
                        })
                      }
                    />
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="customer-digest-zone">{notices.timeZone}</Label>
                    <Input
                      id="customer-digest-zone"
                      className="max-w-64"
                      required
                      value={notificationSettings.timeZone}
                      aria-describedby="customer-digest-zone-hint"
                      onChange={(event) =>
                        update({
                          notifications: {
                            ...notificationSettings,
                            timeZone: event.currentTarget.value,
                          },
                        })
                      }
                    />
                    <p id="customer-digest-zone-hint" className="text-sm text-muted-foreground">
                      {notices.timeZoneHint}
                    </p>
                  </div>
                  {health.isError && <p role="status">{notices.healthError}</p>}
                  {(!data.reviewerUserIds.length ||
                    (health.data?.eligibleReviewers === 0 && !draft.reviewerUserIds) ||
                    (!!health.data?.unavailableReviewers && !draft.reviewerUserIds)) && (
                    <p role="status" className="border-l-2 border-destructive pl-3 text-sm">
                      {!data.reviewerUserIds.length || health.data?.eligibleReviewers === 0
                        ? notices.missing
                        : notices.revoked}
                    </p>
                  )}
                </>
              )}
            </fieldset>
            {saved && <p role="status">{c.saved}</p>}
            {save.isError && (
              <p role="alert" className="text-sm text-destructive">
                {isDenied(save.error) ? t.denied : c.settingsFailed}
              </p>
            )}
            <div>
              <Button type="submit">{t.save}</Button>
            </div>
          </fieldset>
        </form>
      )}
      {settings.isSuccess && (
        <CustomerSupportInsightSettingsPanel client={client} scope={scope} locale={locale} />
      )}
    </PageLayout>
  );
}
