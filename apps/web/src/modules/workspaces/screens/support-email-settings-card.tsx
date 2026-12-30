import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { normalizeError } from "@corely/api-client";
import {
  resolveCorelyLocale,
  SupportEmailSettingsSchema,
  type SupportEmailSettings,
  type UpdateSupportEmailSettings,
} from "@corely/contracts";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Label,
  LoadingSkeleton,
  Textarea,
  useToast,
} from "@corely/ui";
import { SupportEmailCcField } from "@corely/web-features";
import { apiClient } from "@/lib/api-client";
import messages from "./support-email-settings-copy.json";

const endpoint = "/support-email/settings";
const catalogs: Partial<Record<string, typeof messages.en>> = messages;

export function SupportEmailSettingsCard({ workspaceId }: { workspaceId: string }) {
  const { i18n } = useTranslation();
  const locale = resolveCorelyLocale(i18n.resolvedLanguage ?? i18n.language);
  const t = catalogs[locale] ?? messages.en;
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const queryKey = ["support-email-settings", workspaceId];
  const [rotateRevision, setRotateRevision] = useState<number>();
  const [ccDraft, setCcDraft] = useState<{ addresses: string[]; revision: number }>();
  const [ccPending, setCcPending] = useState(false);
  const settings = useQuery({
    queryKey,
    meta: { persist: false },
    gcTime: 0,
    queryFn: async ({ signal }) =>
      SupportEmailSettingsSchema.parse(
        await apiClient.request(endpoint, { method: "GET" }, { workspaceId, signal })
      ),
    retry: false,
  });
  const update = useMutation({
    mutationFn: async (input: UpdateSupportEmailSettings) =>
      SupportEmailSettingsSchema.parse(
        await apiClient.request(
          endpoint,
          { method: "PATCH", body: JSON.stringify(input) },
          { workspaceId }
        )
      ),
    onSuccess: (result, input) => {
      if (input.action === "set-default-cc") {
        setCcDraft(undefined);
      }
      queryClient.setQueryData<SupportEmailSettings>(queryKey, (current) =>
        current && current.revision > result.revision ? current : result
      );
    },
    onError: (error, input) => {
      if (input.action === "set-default-cc" && normalizeError(error).status === 409) {
        setCcDraft(undefined);
      }
      void settings.refetch();
    },
  });

  if (settings.error && [401, 403, 404].includes(normalizeError(settings.error).status)) {
    return null;
  }

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast({ title: t.copied });
    } catch {
      toast({ title: t.copyFailed, variant: "destructive" });
    }
  };

  const data = settings.isError ? undefined : settings.data;
  const updateStatus = update.error ? normalizeError(update.error).status : undefined;
  const formatInstant = (value: string) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(value));
  const expired = data?.pendingTest && Date.parse(data.pendingTest.expiresAt) <= Date.now();

  return (
    <Card role="region" aria-labelledby="support-email-title">
      <CardHeader>
        <CardTitle id="support-email-title">{t.title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {settings.isPending && <LoadingSkeleton variant="form" label={t.loading} />}
        {settings.isError && (
          <div className="space-y-2">
            <p role="alert">{t.loadFailed}</p>
            <Button
              type="button"
              variant="outline"
              disabled={settings.isFetching}
              onClick={() => void settings.refetch()}
            >
              {t.retry}
            </Button>
          </div>
        )}
        {data && (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <p role="status" className="text-sm text-muted-foreground">
                {!data.available
                  ? t.unavailable
                  : data.enabled
                    ? t.active
                    : (data.hasAddress ?? Boolean(data.revision))
                      ? t.paused
                      : t.disabled}
              </p>
              <Button
                type="button"
                variant={data.enabled ? "outline" : "default"}
                disabled={update.isPending || (!data.enabled && !data.available)}
                onClick={() =>
                  update.mutate({
                    action: data.enabled ? "pause" : "enable",
                    expectedRevision: data.revision,
                  })
                }
              >
                {data.enabled ? t.pause : t.enable}
              </Button>
            </div>
            {update.error && (
              <p
                role="alert"
                className="border-l-2 border-destructive pl-3 text-sm text-foreground"
              >
                {updateStatus === 409
                  ? t.stale
                  : updateStatus === 400 && update.variables?.action === "set-default-cc"
                    ? t.invalidCc
                    : t.updateFailed}
              </p>
            )}
            {data.enabled && data.address && (
              <>
                <div className="space-y-2">
                  <Label htmlFor="support-email-address">{t.address}</Label>
                  <div className="flex flex-wrap items-start gap-2 sm:flex-nowrap">
                    <Textarea
                      id="support-email-address"
                      className="min-h-[92px] min-w-0 resize-none [overflow-wrap:anywhere] sm:min-h-10"
                      rows={1}
                      readOnly
                      value={data.address}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void copy(data.address ?? "")}
                    >
                      {t.copyAddress}
                    </Button>
                  </div>
                  <p className="text-sm text-muted-foreground">{t.forwarding}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!data.available || update.isPending}
                    onClick={() =>
                      update.mutate({ action: "start-test", expectedRevision: data.revision })
                    }
                  >
                    {data.pendingTest ? t.restartTest : t.startTest}
                  </Button>
                  <AlertDialog
                    onOpenChange={(open) => setRotateRevision(open ? data.revision : undefined)}
                  >
                    <AlertDialogTrigger asChild>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={!data.available || update.isPending}
                      >
                        {t.rotate}
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>{t.rotateTitle}</AlertDialogTitle>
                        <AlertDialogDescription>{t.rotateDescription}</AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>{t.cancel}</AlertDialogCancel>
                        <AlertDialogAction
                          onClick={() => {
                            if (rotateRevision !== undefined) {
                              update.mutate({ action: "rotate", expectedRevision: rotateRevision });
                            }
                          }}
                        >
                          {t.rotate}
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
                {data.pendingTest && (
                  <div className="space-y-2 rounded-md border p-3">
                    <p className="text-sm" role="status">
                      {expired ? t.expired : t.testInstructions}
                    </p>
                    {!expired && (
                      <>
                        <Label htmlFor="support-email-test-subject">{t.testSubject}</Label>
                        <div className="flex flex-wrap items-start gap-2 sm:flex-nowrap">
                          <Textarea
                            id="support-email-test-subject"
                            className="min-h-[92px] min-w-0 resize-none [overflow-wrap:anywhere] sm:min-h-10"
                            rows={1}
                            readOnly
                            value={data.pendingTest.subject}
                          />
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => void copy(data.pendingTest?.subject ?? "")}
                          >
                            {t.copySubject}
                          </Button>
                        </div>
                        <p className="text-sm text-muted-foreground">
                          {t.expires}{" "}
                          <time dateTime={data.pendingTest.expiresAt}>
                            {formatInstant(data.pendingTest.expiresAt)}
                          </time>
                        </p>
                      </>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      disabled={settings.isFetching}
                      onClick={() => void settings.refetch()}
                    >
                      {t.refreshTest}
                    </Button>
                  </div>
                )}
              </>
            )}
            <div className="grid gap-3 border-t pt-4">
              <SupportEmailCcField
                label={t.defaultCc}
                help={t.defaultCcHelp}
                addLabel={t.addCc}
                removeLabel={t.removeCc}
                clearLabel={t.clearCc}
                invalidLabel={t.invalidCc}
                value={ccDraft?.addresses ?? data.defaultCc ?? []}
                onChange={(addresses) =>
                  setCcDraft({ addresses, revision: ccDraft?.revision ?? data.revision })
                }
                onPendingChange={setCcPending}
                disabled={update.isPending}
              />
              <Button
                type="button"
                className="w-fit"
                variant="outline"
                disabled={update.isPending || ccPending || !ccDraft}
                onClick={() =>
                  ccDraft &&
                  update.mutate({
                    action: "set-default-cc",
                    defaultCc: ccDraft.addresses,
                    expectedRevision: ccDraft.revision,
                  })
                }
              >
                {t.saveDefaultCc}
              </Button>
            </div>
            <p className="text-sm" role="status">
              {data.lastSuccessfulTestAt ? (
                <>
                  {t.passed}{" "}
                  <time dateTime={data.lastSuccessfulTestAt}>
                    {formatInstant(data.lastSuccessfulTestAt)}
                  </time>
                </>
              ) : (
                t.untested
              )}
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
