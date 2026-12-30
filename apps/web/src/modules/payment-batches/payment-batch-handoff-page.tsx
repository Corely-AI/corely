import { useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HttpError, normalizeError } from "@corely/api-client";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Input,
  Label,
  LoadingSkeleton,
  Textarea,
} from "@corely/ui";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud/page-layout";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { workspacesApi } from "@corely/web-shared/shared/workspaces/workspaces-api";
import {
  isProblemDetails,
  PaymentBatchHandoffDeliverySchema,
  PaymentBatchHandoffPreviewSchema,
  PaymentBatchHandoffSettingsSchema,
  PaymentBatchHandoffViewSchema,
  type PaymentBatchHandoffDecision,
  type PaymentBatchHandoffSettings,
} from "@corely/contracts";
import { paymentBatchesClient } from "./payment-batches-api";
import { PaymentBatchMoney } from "./payment-batches-page";

const path = "/finance/payment-batch-handoff";
const privateQuery = { persist: false };
const title = "Payment approval and handoff";

function failureMessage(error: unknown) {
  if (error instanceof HttpError && typeof error.body === "string") {
    try {
      const problem: unknown = JSON.parse(error.body);
      if (isProblemDetails(problem)) {
        return problem.detail;
      }
    } catch {
      return normalizeError(error).detail;
    }
  }
  return normalizeError(error).detail;
}

const statusLabel = {
  PENDING: "Pending approval",
  APPROVED: "Approved",
  RETURNED: "Returned for correction",
  REJECTED: "Rejected",
  WITHDRAWN: "Withdrawn",
  QUEUED: "Queued",
  DISPATCHING: "Sending",
  DELIVERED: "Delivered",
  FAILED: "Delivery failed",
  UNCERTAIN: "Delivery outcome needs review",
};

function clientFor(workspaceId: string, id: string) {
  const root = `${path}/${encodeURIComponent(id)}`;
  const request = (
    endpoint: string,
    method: "GET" | "POST" | "PUT" = "GET",
    data?: unknown,
    key?: string
  ) =>
    apiClient.request(
      endpoint,
      {
        method,
        headers: { "X-Workspace-Id": workspaceId, "Content-Type": "application/json" },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      },
      { workspaceScope: "none", idempotencyKey: key }
    );
  return {
    view: async (version?: number) =>
      PaymentBatchHandoffViewSchema.parse(
        await request(`${root}${version ? `?version=${version}` : ""}`)
      ),
    settings: async () =>
      PaymentBatchHandoffSettingsSchema.nullable().parse(
        ((await request(`${path}/settings`)) as { settings?: unknown }).settings
      ),
    configure: async (data: PaymentBatchHandoffSettings) =>
      PaymentBatchHandoffSettingsSchema.parse(await request(`${path}/settings`, "PUT", data)),
    decide: async (data: PaymentBatchHandoffDecision) =>
      PaymentBatchHandoffViewSchema.parse(await request(`${root}/decision`, "POST", data)),
    preview: async (version: number) =>
      PaymentBatchHandoffPreviewSchema.parse(await request(`${root}/preview?version=${version}`)),
    send: async (version: number, previewRevision: string, key: string) =>
      PaymentBatchHandoffDeliverySchema.parse(
        await request(`${root}/send`, "POST", { version, previewRevision, confirm: true }, key)
      ),
  };
}

const initial = {
  reviewerId: "",
  alternateId: null,
  senderIds: [],
  recipients: [],
  language: "en",
  template: "SUMMARY",
  sendingEnabled: false,
  requireOriginals: false,
} satisfies PaymentBatchHandoffSettings;

function Configure({
  workspaceId,
  value,
  save,
  pending,
}: {
  workspaceId: string;
  value: PaymentBatchHandoffSettings | null;
  save: (value: PaymentBatchHandoffSettings) => void;
  pending: boolean;
}) {
  const [settings, setSettings] = useState<PaymentBatchHandoffSettings>(value ?? initial);
  const [recipients, setRecipients] = useState(value?.recipients.join("\n") ?? "");
  const [invalid, setInvalid] = useState(false);
  const members = useQuery({
    queryKey: ["handoff-members", workspaceId],
    queryFn: () => workspacesApi.listMembers(workspaceId),
    meta: privateQuery,
  });
  const active = members.data?.members.filter(({ status }) => status === "ACTIVE") ?? [];
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = PaymentBatchHandoffSettingsSchema.safeParse({
      ...settings,
      recipients: recipients
        .split(/[\n,;]/)
        .map((value) => value.trim())
        .filter(Boolean),
    });
    setInvalid(!parsed.success);
    if (parsed.success) save(parsed.data);
  };
  const options = active.map(({ userId, name, email }) => (
    <option value={userId} key={userId}>
      {name || email || userId}
    </option>
  ));
  const selectClass = "w-full rounded-md border bg-background p-2 text-sm";
  return (
    <form className="space-y-4" onSubmit={submit}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Label className="space-y-2">
          Reviewer
          <select
            className={selectClass}
            value={settings.reviewerId}
            onChange={(event) => setSettings({ ...settings, reviewerId: event.target.value })}
            required
          >
            <option value="">Select reviewer</option>
            {options}
          </select>
        </Label>
        <Label className="space-y-2">
          Alternate reviewer
          <select
            className={selectClass}
            value={settings.alternateId ?? ""}
            onChange={(event) =>
              setSettings({ ...settings, alternateId: event.target.value || null })
            }
          >
            <option value="">None</option>
            {options}
          </select>
        </Label>
      </div>
      <fieldset className="space-y-2">
        <legend>Finance members</legend>
        {active.map(({ userId, name, email }) => (
          <Label className="flex items-center gap-2" key={userId}>
            <Checkbox
              checked={settings.senderIds.includes(userId)}
              onCheckedChange={(checked) =>
                setSettings({
                  ...settings,
                  senderIds:
                    checked === true
                      ? [...settings.senderIds, userId]
                      : settings.senderIds.filter((id) => id !== userId),
                })
              }
            />
            {name || email || userId}
          </Label>
        ))}
      </fieldset>
      <Label className="space-y-2">
        Optional email recipients, one per line
        <Textarea
          value={recipients}
          onChange={(event) => setRecipients(event.target.value)}
          required={settings.sendingEnabled}
        />
      </Label>
      <div className="grid gap-3 sm:grid-cols-2">
        <Label className="space-y-2">
          Message language
          <select
            className={selectClass}
            value={settings.language}
            onChange={(event) => {
              const language = event.target.value;
              if (language === "en" || language === "de" || language === "vi")
                setSettings({ ...settings, language });
            }}
          >
            <option value="en">English</option>
            <option value="de">Deutsch</option>
            <option value="vi">Tiếng Việt</option>
          </select>
        </Label>
        <Label className="space-y-2">
          Message template
          <select
            className={selectClass}
            value={settings.template}
            onChange={(event) =>
              setSettings({
                ...settings,
                template: event.target.value === "SUMMARY" ? "SUMMARY" : "REFERENCE_ONLY",
              })
            }
          >
            <option value="SUMMARY">Summary and links</option>
            <option value="REFERENCE_ONLY">Links only</option>
          </select>
        </Label>
      </div>
      <Label className="flex gap-2">
        <Checkbox
          checked={settings.sendingEnabled}
          onCheckedChange={(checked) =>
            setSettings({ ...settings, sendingEnabled: checked === true })
          }
        />
        Enable sending
      </Label>
      <Label className="flex gap-2">
        <Checkbox
          checked={settings.requireOriginals}
          onCheckedChange={(checked) =>
            setSettings({ ...settings, requireOriginals: checked === true })
          }
        />
        Require original documents
      </Label>
      {(invalid || members.isError) && (
        <p role="alert" className="text-destructive">
          Check the recipients and reviewer settings.
        </p>
      )}
      <Button type="submit" disabled={pending || members.isPending}>
        Save settings
      </Button>
    </form>
  );
}

function Handoff({ workspaceId, id }: { workspaceId: string; id: string }) {
  const cache = useQueryClient();
  const client = useMemo(() => clientFor(workspaceId, id), [workspaceId, id]);
  const [configuring, setConfiguring] = useState(false);
  const [params, setParams] = useSearchParams();
  const pinned = params.get("version");
  const historical =
    pinned && /^[1-9][0-9]*$/.test(pinned) && Number.isSafeInteger(Number(pinned))
      ? Number(pinned)
      : undefined;
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const command = useRef<{ revision: string; key: string } | undefined>(undefined);
  const key = ["payment-handoff", workspaceId, id, historical];
  const batch = useQuery({
    queryKey: ["payment-batch", workspaceId, id],
    queryFn: ({ signal }) => paymentBatchesClient(workspaceId).get(id, signal),
    meta: privateQuery,
  });
  const view = useQuery({
    queryKey: key,
    queryFn: () => client.view(historical),
    meta: privateQuery,
    refetchInterval: (query) =>
      ["QUEUED", "DISPATCHING"].includes(query.state.data?.delivery?.status ?? "") ? 3000 : false,
  });
  const settings = useQuery({
    queryKey: ["payment-handoff-settings", workspaceId],
    queryFn: client.settings,
    enabled: Boolean(configuring && view.data?.canConfigure),
    meta: privateQuery,
  });
  const config = useMutation({
    mutationFn: client.configure,
    onSuccess: () => {
      setConfiguring(false);
      void settings.refetch();
    },
    onSettled: () => void cache.invalidateQueries({ queryKey: key }),
  });
  const preview = useMutation({
    mutationFn: client.preview,
    onMutate: () => {
      setConfirmed(false);
      if (view.data?.delivery?.status === "FAILED") command.current = undefined;
    },
  });
  const decision = useMutation({
    mutationFn: client.decide,
    onSuccess: () => {
      setReason("");
      preview.reset();
    },
    onSettled: () => void cache.invalidateQueries({ queryKey: key }),
  });
  const send = useMutation({
    mutationFn: ({ version, revision }: { version: number; revision: string }) => {
      if (command.current?.revision !== revision)
        command.current = { revision, key: crypto.randomUUID() };
      return client.send(version, revision, command.current.key);
    },
    onSuccess: () => {
      setConfirmed(false);
      preview.reset();
    },
    onSettled: () => void cache.invalidateQueries({ queryKey: key }),
  });
  const version = historical ?? batch.data?.manifest.version ?? 1;
  const state = view.data;
  const review = state?.review;
  const delivery = state?.delivery;
  const message = preview.data?.version === version ? preview.data : undefined;
  const sourceLink = (kind: string, id: string) =>
    kind === "BILL"
      ? `/purchasing/vendor-bills/${encodeURIComponent(id)}`
      : `/expenses/claims/${encodeURIComponent(id)}`;
  const failure =
    batch.error ??
    view.error ??
    config.error ??
    settings.error ??
    decision.error ??
    preview.error ??
    send.error;
  const choose = (action: PaymentBatchHandoffDecision["action"]) => {
    if (action === "SUBMIT") {
      decision.mutate({ action, version });
    } else if (review?.version === version) {
      const reviewId = review.id;
      if (action === "APPROVE") {
        decision.mutate({ action, version, reviewId });
      } else {
        decision.mutate({ action, version, reviewId, reason });
      }
    }
  };
  const download = () => {
    if (!message) return;
    const url = URL.createObjectURL(
      new Blob([`${message.subject}\n\n${message.body}\n`], { type: "text/plain" })
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `payment-request-${message.version}.txt`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <PageLayout>
      <PageHeader
        title={title}
        back={{ to: `/finance/payment-batches/${id}`, label: "Payment batch" }}
      />
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {failureMessage(failure)}
        </p>
      )}
      {(batch.isPending || view.isPending) && (
        <LoadingSkeleton variant="detail" label="Loading payment request" />
      )}
      {state && batch.data && (
        <div className="grid items-start gap-4 xl:grid-cols-2">
          {version === batch.data.manifest.version && (
            <Card>
              <CardHeader>
                <CardTitle>Payment breakdown</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <ul className="divide-y">
                  {batch.data.lines.map(({ source, documentRef, state }) => (
                    <li className="p-2" key={`${source.kind}:${source.id}`}>
                      <Link className="break-all underline" to={sourceLink(source.kind, source.id)}>
                        {documentRef || source.id}
                      </Link>
                      {state !== "READY" && (
                        <p className="text-sm text-destructive">
                          {state.toLowerCase().replace(/_/g, " ")}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
                <ul>
                  {batch.data.subtotals.map(({ amountMinor, currency, scale }) => (
                    <li key={currency}>
                      <PaymentBatchMoney amount={amountMinor} currency={currency} scale={scale} />
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle>{review ? statusLabel[review.status] : "Awaiting submission"}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <Label className="space-y-2">
                Review version
                <Input
                  type="number"
                  min={1}
                  max={batch.data.manifest.version}
                  value={version}
                  onChange={(event) => {
                    const candidate = event.target.valueAsNumber;
                    if (
                      Number.isInteger(candidate) &&
                      candidate >= 1 &&
                      candidate <= (batch.data?.manifest.version ?? 1)
                    ) {
                      const next = new URLSearchParams(params);
                      if (candidate === batch.data?.manifest.version) {
                        next.delete("version");
                      } else {
                        next.set("version", String(candidate));
                      }
                      setParams(next, { replace: true });
                      preview.reset();
                    }
                  }}
                />
              </Label>
              {!state.configured && (
                <p>Configure reviewers and recipients before sending a request.</p>
              )}
              {state.canPreview && <p>Payment request available in Corely.</p>}
              {review?.reason && <p className="break-words">{review.reason}</p>}
              {delivery && <p role="status">{statusLabel[delivery.status]}</p>}
              {(state.canDecide || state.canWithdraw) && (
                <Label className="space-y-2">
                  Reason
                  <Textarea
                    maxLength={500}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                  />
                </Label>
              )}
              <div className="flex flex-wrap gap-2">
                {state.canConfigure && version === batch.data.manifest.version && (
                  <Button variant="outline" onClick={() => setConfiguring(!configuring)}>
                    Configure handoff
                  </Button>
                )}
                {state.canSubmit && (
                  <Button disabled={decision.isPending} onClick={() => choose("SUBMIT")}>
                    Request approval
                  </Button>
                )}
                {state.canDecide && (
                  <>
                    <Button disabled={decision.isPending} onClick={() => choose("APPROVE")}>
                      Approve request
                    </Button>
                    <Button
                      variant="outline"
                      disabled={!reason.trim() || decision.isPending}
                      onClick={() => choose("RETURN")}
                    >
                      Return for correction
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!reason.trim() || decision.isPending}
                      onClick={() => choose("REJECT")}
                    >
                      Reject request
                    </Button>
                  </>
                )}
                {state.canWithdraw && (
                  <Button
                    variant="outline"
                    disabled={!reason.trim() || decision.isPending}
                    onClick={() => choose("WITHDRAW")}
                  >
                    Withdraw request
                  </Button>
                )}
                {state.canPreview && (
                  <Button disabled={preview.isPending} onClick={() => preview.mutate(version)}>
                    Preview handoff
                  </Button>
                )}
                {delivery && (
                  <Button variant="outline" onClick={() => void view.refetch()}>
                    Refresh delivery status
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
          {configuring && state.canConfigure && version === batch.data.manifest.version && (
            <Card>
              <CardHeader>
                <CardTitle>Workspace handoff settings</CardTitle>
              </CardHeader>
              <CardContent>
                {settings.isPending && (
                  <LoadingSkeleton variant="form" label="Loading handoff settings" />
                )}
                {settings.isSuccess && (
                  <Configure
                    workspaceId={workspaceId}
                    value={settings.data}
                    save={config.mutate}
                    pending={config.isPending}
                  />
                )}
              </CardContent>
            </Card>
          )}
          {message && state.canPreview && (
            <Card>
              <CardHeader>
                <CardTitle>{message.subject}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="break-words">{message.recipients.join(", ")}</p>
                <pre className="whitespace-pre-wrap break-words font-sans text-sm">
                  {message.body}
                </pre>
                <ul>
                  {message.evidence.map(({ source, available, authenticatedPath }) => (
                    <li key={`${source.kind}:${source.id}`}>
                      <Link className="break-all underline" to={authenticatedPath}>
                        {source.id}
                      </Link>
                      {!available && " · Missing original"}
                    </li>
                  ))}
                </ul>
                {!message.canSend && <p>Sending is unavailable. You can download the request.</p>}
                {message.canSend && (!delivery || delivery.status === "FAILED") && (
                  <Label className="flex gap-2">
                    <Checkbox
                      checked={confirmed}
                      onCheckedChange={(checked) => setConfirmed(checked === true)}
                    />
                    I confirm the recipients and contents
                  </Label>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={download}>
                    Download request
                  </Button>
                  {message.canSend && (!delivery || delivery.status === "FAILED") && (
                    <Button
                      disabled={!confirmed || send.isPending}
                      onClick={() => {
                        if (message.revision && message.version)
                          send.mutate({ version: message.version, revision: message.revision });
                      }}
                    >
                      Send approved request
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </PageLayout>
  );
}

export function PaymentBatchHandoffPage() {
  const { activeWorkspaceId } = useWorkspace();
  const { id } = useParams();
  return activeWorkspaceId && id ? (
    <Handoff key={`${activeWorkspaceId}:${id}`} workspaceId={activeWorkspaceId} id={id} />
  ) : null;
}
