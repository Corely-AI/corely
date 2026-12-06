import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { normalizeError } from "@corely/api-client";
import {
  ApprovedPaidCoachingPolicySchema,
  PaidCoachingPolicySchema,
  SignDraftListSchema,
  type PaidCoachingPolicy,
  type ServiceOfferingDto,
} from "@corely/contracts";
import {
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
import { z } from "zod";

const policyOutputSchema = z.object({ policy: ApprovedPaidCoachingPolicySchema.nullable() });
const defaults: PaidCoachingPolicy = {
  resourceId: "",
  signTemplateId: "",
  signTemplateRevision: 1,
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
  const endpoint = "/booking/services/" + encodeURIComponent(service.id) + "/paid-coaching";
  const queryKey = ["booking", service.workspaceId, service.id, "paid-coaching"];
  const enabled = !service.isActive && Boolean(service.workspaceId);
  const form = useForm<PaidCoachingPolicy>({
    resolver: zodResolver(PaidCoachingPolicySchema),
    defaultValues: defaults,
  });
  const policy = useQuery({
    queryKey,
    queryFn: async () => policyOutputSchema.parse(await apiClient.get(endpoint)),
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
      const first = SignDraftListSchema.parse(await apiClient.get("/sign/templates"));
      const items = [...first.items];
      let cursor = first.nextCursor;
      while (cursor) {
        const next = SignDraftListSchema.parse(
          await apiClient.get("/sign/templates?cursor=" + encodeURIComponent(cursor))
        );
        items.push(...next.items);
        cursor = next.nextCursor;
      }
      return items.filter((template) => !template.archived);
    },
    enabled,
    retry: false,
  });

  useEffect(() => {
    const saved = policy.data?.policy;
    if (saved) {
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
      policyOutputSchema.parse(await apiClient.put(endpoint, values)),
    onSuccess: (value) => queries.setQueryData(queryKey, value),
  });
  const errors = form.formState.errors;
  const enabledSend = form.watch("autoSendAfterPayment");
  const selectedTemplate = form.register("signTemplateId");

  return (
    <Card>
      <CardHeader>
        <CardTitle>{uiCopy("title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {!enabled ? (
          <p className="text-sm text-muted-foreground">{uiCopy("private-first")}</p>
        ) : null}
        {enabled && (policy.isPending || resources.isPending || templates.isPending) ? (
          <p role="status" className="text-sm">
            {uiCopy("loading")}
          </p>
        ) : null}
        {enabled && (policy.isError || resources.isError || templates.isError) ? (
          <p role="alert" className="text-sm text-destructive">
            {uiCopy("load-error")}
          </p>
        ) : null}
        {enabled && policy.isSuccess && resources.isSuccess && templates.isSuccess ? (
          <form onSubmit={form.handleSubmit((values) => save.mutate(values))} className="space-y-4">
            <p className="text-sm text-muted-foreground">{uiCopy("private-preview")}</p>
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
                    const revision = templates.data.find(
                      (item) => item.templateId === event.target.value
                    )?.revision;
                    if (revision)
                      {form.setValue("signTemplateRevision", revision, { shouldDirty: true });}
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
                <Input
                  id="coaching-revision"
                  type="number"
                  min={1}
                  required
                  {...form.register("signTemplateRevision", { valueAsNumber: true })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="coaching-deadline">{uiCopy("deadline")}</Label>
                <Input
                  id="coaching-deadline"
                  type="number"
                  min={1}
                  max={43200}
                  required
                  {...form.register("signatureDeadlineMinutesBeforeStart", { valueAsNumber: true })}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="coaching-consent">{uiCopy("consent")}</Label>
              <Textarea
                id="coaching-consent"
                required
                maxLength={2000}
                {...form.register("signConsent")}
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={enabledSend}
                onCheckedChange={(checked) =>
                  form.setValue("autoSendAfterPayment", checked === true, { shouldDirty: true })
                }
              />
              {uiCopy("auto-send")}
            </label>
            <p className="text-sm text-muted-foreground">{uiCopy("full-refund")}</p>
            {Object.keys(errors).length ? (
              <p role="alert" className="text-sm text-destructive">
                {uiCopy("invalid")}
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
            <Button type="submit" disabled={save.isPending}>
              {uiCopy("save")}
            </Button>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}
