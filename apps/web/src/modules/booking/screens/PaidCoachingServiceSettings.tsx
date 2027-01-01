import { useWorkspace } from "@/shared/workspaces/workspace-provider";
import {
  templateToQuestionText,
  toQuestionnaireTemplate,
} from "@/shared/lib/coaching-questionnaire-draft";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { normalizeError } from "@corely/api-client";
import {
  PaidCoachingDebriefSchema,
  PaidCoachingPolicyOutputSchema,
  PaidCoachingPolicySchema,
  PaidCoachingPreparationSchema,
  SignPublishedSingleSignerTemplateListSchema,
  type PaidCoachingPolicy,
  type ServiceOfferingDto,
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
  Checkbox,
  Input,
  Label,
  Textarea,
} from "@corely/ui";
import { apiClient } from "@/lib/api-client";
import { bookingApi } from "@/lib/booking-api";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import { toast } from "sonner";
import {
  PaidCoachingDebriefFields,
  toDebriefSettings,
  toDebriefSettingsDraft,
} from "./paid-coaching-debrief-fields";
import {
  PaidCoachingProgrammeFields,
  toProgrammeSettings,
  toProgrammeSettingsDraft,
} from "./paid-coaching-programme-fields";
import { PaidCoachingPreparationFields, prepDefaults } from "./paid-coaching-preparation-fields";

const defaults: PaidCoachingPolicy = {
  resourceId: "",
  signTemplateId: "",
  signTemplateRevision: 0,
  signConsent: "",
  signatureDeadlineMinutesBeforeStart: 1440,
  refundPolicy: "FULL_REFUND",
  autoSendAfterPayment: false,
};

const selectClass =
  "flex min-h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

export function PaidCoachingServiceSettings({ service }: { service: ServiceOfferingDto }) {
  const uiCopy = useUiCopy("ui.booking-paid-coaching-settings");
  const queries = useQueryClient();
  const { activeWorkspace } = useWorkspace();
  const [copied, setCopied] = useState(false);
  const [prepDraft, setPrepDraft] = useState(prepDefaults);
  const [debrief, setDebrief] = useState(toDebriefSettingsDraft);
  const [programme, setProgramme] = useState(toProgrammeSettingsDraft);
  const [debriefInvalid, setDebriefInvalid] = useState(false);
  const endpoint = "/booking/services/" + encodeURIComponent(service.id) + "/paid-coaching";
  const queryKey = ["booking", service.workspaceId, service.id, "paid-coaching"];
  const enabled = !service.isActive && Boolean(service.workspaceId);
  const form = useForm<PaidCoachingPolicy>({
    resolver: zodResolver(PaidCoachingPolicySchema),
    defaultValues: defaults,
  });
  const policy = useQuery({
    queryKey,
    queryFn: async () => PaidCoachingPolicyOutputSchema.parse(await apiClient.get(endpoint)),
    enabled,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const resources = useQuery({
    queryKey: ["booking", service.workspaceId, "paid-coaching-resources"],
    queryFn: async () => {
      let page = 1;
      const request = () =>
        bookingApi.listResources({ type: "STAFF", isActive: true, page, pageSize: 100 });
      let result = await request();
      const items = [...result.items];
      while (result.pageInfo.hasNextPage) {
        page++;
        result = await request();
        items.push(...result.items);
      }
      return items.filter((resource) => resource.workspaceId === service.workspaceId);
    },
    enabled,
  });
  const templates = useQuery({
    queryKey: ["sign", service.workspaceId, "paid-coaching-templates"],
    queryFn: async () => {
      const endpoint = "/sign/templates/published/single-signer";
      const first = SignPublishedSingleSignerTemplateListSchema.parse(
        await apiClient.get(endpoint)
      );
      const items = [...first.items];
      let cursor = first.nextCursor;
      while (cursor) {
        const next = SignPublishedSingleSignerTemplateListSchema.parse(
          await apiClient.get(endpoint + "?cursor=" + encodeURIComponent(cursor))
        );
        items.push(...next.items);
        cursor = next.nextCursor;
      }
      return items;
    },
    enabled,
    retry: false,
  });

  useEffect(() => {
    const saved = policy.data?.policy;
    if (saved) {
      const prep = saved.prep;
      setPrepDraft(
        prep
          ? {
              enabled: true,
              templateTitle:
                prep.template?.title?.en ?? Object.values(prep.template?.title ?? {})[0] ?? "",
              questions: templateToQuestionText(prep.template, "en"),
              hoursBeforeSession: prep.hoursBeforeSession ?? prepDefaults.hoursBeforeSession,
              emailSubject: prep.emailSubject ?? prepDefaults.emailSubject,
              emailBody: prep.emailBody ?? prepDefaults.emailBody,
              meetingUrl: prep.meetingUrl ?? prepDefaults.meetingUrl,
            }
          : prepDefaults
      );
      setDebrief(toDebriefSettingsDraft(saved.debrief));
      setProgramme(toProgrammeSettingsDraft(saved));
      form.reset({
        resourceId: saved.resourceId,
        signTemplateId: saved.signTemplateId,
        signTemplateRevision: saved.signTemplateRevision,
        signConsent: saved.signConsent,
        signatureDeadlineMinutesBeforeStart: saved.signatureDeadlineMinutesBeforeStart,
        refundPolicy: saved.refundPolicy,
        autoSendAfterPayment: saved.autoSendAfterPayment,
      });
    }
  }, [form, policy.data]);

  const save = useMutation({
    mutationFn: async (values: PaidCoachingPolicy) =>
      PaidCoachingPolicyOutputSchema.parse(await apiClient.put(endpoint, values)),
    onSuccess: (value) => queries.setQueryData(queryKey, value),
  });
  const restore = useMutation({
    mutationFn: async () => PaidCoachingPolicyOutputSchema.parse(await apiClient.delete(endpoint)),
    onSuccess: (value) => {
      save.reset();
      form.reset(defaults);
      queries.setQueryData(queryKey, value);
      toast.success(uiCopy("restored"));
    },
  });

  const slug = activeWorkspace?.id === service.workspaceId ? activeWorkspace?.slug : undefined;
  const checkoutUrl =
    slug && policy.data?.policy?.autoSendAfterPayment
      ? new URL(
          "/w/" + encodeURIComponent(slug) + "/coaching/" + encodeURIComponent(service.id),
          window.location.origin
        ).toString()
      : null;
  const errors = form.formState.errors;
  const enabledSend = form.watch("autoSendAfterPayment");
  const selectedTemplate = form.register("signTemplateId");
  const templateId = form.watch("signTemplateId");
  const revision = form.watch("signTemplateRevision");
  const revisions: readonly number[] =
    templates.data?.find((template) => template.templateId === templateId)?.revisions ?? [];
  const loadError = enabled && (policy.isError || resources.isError || templates.isError);
  const retrying = policy.isFetching || resources.isFetching || templates.isFetching;
  const lastLoadError = useRef("");
  const loadErrorKey = [
    policy.errorUpdateCount,
    resources.errorUpdateCount,
    templates.errorUpdateCount,
  ].join(":");
  const loadErrorMessage = uiCopy("load-error");

  useEffect(() => {
    if (loadError && lastLoadError.current !== loadErrorKey) {
      lastLoadError.current = loadErrorKey;
      toast.error(loadErrorMessage, { id: "paid-coaching-settings:" + service.id });
    }
  }, [loadError, loadErrorKey, loadErrorMessage, service.id]);

  function retryFailedQueries() {
    for (const query of [policy, resources, templates]) {
      if (query.isError) {
        void query.refetch();
      }
    }
  }

  function saveSettings(values: PaidCoachingPolicy) {
    if (save.isPending || restore.isPending) {
      return;
    }
    const selected = templates.data?.find(
      (template) => template.templateId === values.signTemplateId
    );
    if (!selected?.revisions.includes(values.signTemplateRevision)) {
      form.setError("signTemplateRevision", { type: "validate" });
      return;
    }
    const draft = toDebriefSettings(debrief, policy.data?.policy?.debrief);
    const parsedDebrief = PaidCoachingDebriefSchema.optional().safeParse(draft);
    setDebriefInvalid(!parsedDebrief.success);
    if (!parsedDebrief.success) {
      return;
    }
    const proposed = {
      ...values,
      ...toProgrammeSettings(programme),
      debrief: parsedDebrief.data,
    };
    if (!prepDraft.enabled) {
      save.mutate({ ...proposed, prep: undefined });
      return;
    }
    const { hoursBeforeSession, emailSubject, emailBody, meetingUrl, templateTitle, questions } =
      prepDraft;
    const savedTemplate = policy.data?.policy?.prep?.template;
    const savedTitle = savedTemplate?.title.en ?? Object.values(savedTemplate?.title ?? {})[0];
    const prep = PaidCoachingPreparationSchema.safeParse({
      hoursBeforeSession,
      emailSubject,
      emailBody,
      ...(meetingUrl ? { meetingUrl } : {}),
      template:
        savedTemplate &&
        templateTitle.trim() === savedTitle?.trim() &&
        questions === templateToQuestionText(savedTemplate, "en")
          ? savedTemplate
          : toQuestionnaireTemplate(templateTitle.trim(), "en", questions),
    });
    if (!templateTitle.trim() || !prep.success) {
      form.setError("prep", { type: "validate" });
      return;
    }
    form.clearErrors("prep");
    save.mutate({ ...proposed, prep: prep.data });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{uiCopy("title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {checkoutUrl ? (
          <div className="space-y-2">
            <Label htmlFor="coaching-booking-link">{uiCopy("checkout-link")}</Label>
            <div className="flex flex-wrap gap-2">
              <Input
                id="coaching-booking-link"
                className="min-w-40 flex-1"
                value={checkoutUrl}
                readOnly
                onFocus={(event) => event.currentTarget.select()}
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  void navigator.clipboard.writeText(checkoutUrl).then(
                    () => setCopied(true),
                    () => document.getElementById("coaching-booking-link")?.focus()
                  );
                }}
              >
                {uiCopy(copied ? "checkout-copied" : "checkout-copy")}
              </Button>
            </div>
          </div>
        ) : null}
        {!enabled ? (
          <p className="text-sm text-muted-foreground">{uiCopy("private-first")}</p>
        ) : null}
        {enabled && (policy.isPending || resources.isPending || templates.isPending) ? (
          <p role="status" className="text-sm">
            {uiCopy("loading")}
          </p>
        ) : null}
        {loadError ? (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-destructive">
              {loadErrorMessage}
            </p>
            <Button
              type="button"
              variant="outline"
              disabled={retrying}
              onClick={retryFailedQueries}
            >
              {uiCopy(retrying ? "loading" : "retry")}
            </Button>
          </div>
        ) : null}
        {enabled && policy.data?.policy ? (
          <div className="space-y-2">
            {restore.isError ? (
              <p
                role="alert"
                className="rounded-md border border-destructive p-3 text-sm text-foreground"
              >
                {uiCopy(
                  normalizeError(restore.error).status === 409 ? "restore-blocked" : "restore-error"
                )}
              </p>
            ) : null}
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  disabled={save.isPending || restore.isPending}
                >
                  {uiCopy(restore.isPending ? "restoring" : "restore")}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{uiCopy("restore-title")}</AlertDialogTitle>
                  <AlertDialogDescription>{uiCopy("restore-description")}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{uiCopy("restore-cancel")}</AlertDialogCancel>
                  <AlertDialogAction onClick={() => restore.mutate()}>
                    {uiCopy("restore")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        ) : null}
        {enabled && policy.isSuccess && resources.isSuccess && templates.isSuccess ? (
          <form onSubmit={form.handleSubmit(saveSettings)}>
            <fieldset disabled={save.isPending || restore.isPending} className="space-y-4">
              <p className="text-sm text-muted-foreground">{uiCopy("private-preview")}</p>
              {templates.data.length === 0 && <p className="text-sm">{uiCopy("no-templates")}</p>}
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="coaching-resource">{uiCopy("resource")}</Label>
                  <select
                    id="coaching-resource"
                    className={selectClass}
                    {...form.register("resourceId")}
                    required
                  >
                    <option value="">{uiCopy("choose")}</option>
                    {resources.data.map((resource) => (
                      <option key={resource.id} value={resource.id}>
                        {resource.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="coaching-template">{uiCopy("template")}</Label>
                  <select
                    id="coaching-template"
                    className={selectClass}
                    {...selectedTemplate}
                    required
                    onChange={(event) => {
                      void selectedTemplate.onChange(event);
                      const latest = templates.data.find(
                        (item) => item.templateId === event.target.value
                      )?.revisions[0];
                      form.setValue("signTemplateRevision", latest ?? 0, { shouldDirty: true });
                    }}
                  >
                    <option value="">{uiCopy("choose")}</option>
                    {templates.data.map((template) => (
                      <option key={template.templateId} value={template.templateId}>
                        {template.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="coaching-revision">{uiCopy("revision")}</Label>
                  <select
                    id="coaching-revision"
                    className={selectClass}
                    required
                    value={revisions.includes(revision) ? revision : ""}
                    {...form.register("signTemplateRevision", { valueAsNumber: true })}
                  >
                    <option value="">{uiCopy("choose")}</option>
                    {revisions.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="coaching-deadline">{uiCopy("deadline")}</Label>
                  <Input
                    id="coaching-deadline"
                    type="number"
                    min={1}
                    max={43200}
                    required
                    {...form.register("signatureDeadlineMinutesBeforeStart", {
                      valueAsNumber: true,
                    })}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="coaching-consent">{uiCopy("consent")}</Label>
                <Textarea
                  id="coaching-consent"
                  required
                  maxLength={2000}
                  aria-invalid={Boolean(errors.signConsent)}
                  aria-describedby={errors.signConsent ? "coaching-consent-error" : undefined}
                  {...form.register("signConsent")}
                />
                {errors.signConsent ? (
                  <p id="coaching-consent-error" className="text-sm text-destructive">
                    {uiCopy("consent-error")}
                  </p>
                ) : null}
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={enabledSend}
                  disabled={save.isPending}
                  onCheckedChange={(checked) =>
                    form.setValue("autoSendAfterPayment", checked === true, { shouldDirty: true })
                  }
                />
                {uiCopy("auto-send")}
              </label>
              <p className="text-sm text-muted-foreground">{uiCopy("full-refund")}</p>
              <PaidCoachingProgrammeFields draft={programme} onChange={setProgramme} />
              <PaidCoachingPreparationFields
                prepDraft={prepDraft}
                setPrepDraft={setPrepDraft}
                requiresMeetingUrl={!policy.data?.appointmentPreparationEnabled}
              />
              <PaidCoachingDebriefFields draft={debrief} onChange={setDebrief} />
              {debriefInvalid && (
                <p role="alert" className="text-sm text-destructive">
                  {uiCopy("debrief-invalid")}
                </p>
              )}
              {Object.keys(errors).length ? (
                <p role="alert" className="text-sm text-destructive">
                  {uiCopy(errors.prep ? "prep-invalid" : "invalid")}
                </p>
              ) : null}
              {save.isError ? (
                <p role="alert" className="text-sm text-destructive">
                  {normalizeError(save.error).detail || uiCopy("save-error")}
                </p>
              ) : null}
              {save.isSuccess ? (
                <p role="status" className="text-sm">
                  {uiCopy("saved")}
                </p>
              ) : null}
              <Button type="submit" disabled={save.isPending || templates.data.length === 0}>
                {uiCopy("save")}
              </Button>
            </fieldset>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}
