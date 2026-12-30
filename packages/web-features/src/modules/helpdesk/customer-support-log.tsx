import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Input, Label, Textarea } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import { LogCustomerSupportQuestionSchema } from "@corely/contracts";
import { customerSupportKeys, customerSupportPath } from "./customer-support-client";
import { customerSupportCopy, customerSupportStatusCopy } from "./customer-support-copy";
import type { CustomerSupportViewProps } from "./customer-support-page";
import { helpdeskErrorKind } from "./helpdesk-copy";

export function LogCustomerSupportQuestion({ client, scope, locale }: CustomerSupportViewProps) {
  const t = customerSupportStatusCopy(locale);
  const c = customerSupportCopy(locale);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController>();
  const retryKeys = useRef(new Map<string, string>());
  useEffect(() => () => request.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current) {
      return;
    }
    const form = new FormData(event.currentTarget);
    const input = {
      title: String(form.get("title") ?? "").trim(),
      description: String(form.get("description") ?? "").trim(),
      contact: {
        email: String(form.get("email") ?? "").trim(),
        name: String(form.get("name") ?? "").trim() || undefined,
      },
    };
    const signature = JSON.stringify(input);
    const key = retryKeys.current.get(signature) ?? crypto.randomUUID();
    const parsed = LogCustomerSupportQuestionSchema.safeParse({ ...input, idempotencyKey: key });
    if (!parsed.success) {
      setError(t.errors.invalid);
      return;
    }
    retryKeys.current.set(signature, key);
    const abort = new AbortController();
    request.current = abort;
    setError("");
    setBusy(true);
    try {
      const detail = await client.log(parsed.data, abort.signal);
      if (!abort.signal.aborted) {
        void queryClient.invalidateQueries({ queryKey: customerSupportKeys.lists(scope) });
        navigate(`${customerSupportPath}/${detail.ticket.id}`);
      }
    } catch (failure) {
      if (!abort.signal.aborted) {
        setError(t.errors[helpdeskErrorKind(failure)]);
      }
    } finally {
      if (!abort.signal.aborted) {
        request.current = undefined;
        setBusy(false);
      }
    }
  }

  return (
    <PageLayout>
      <PageHeader title={c.log} back={{ label: c.queue, to: customerSupportPath }} />
      <form
        className="rounded-lg border bg-card p-4 sm:p-6"
        onSubmit={(event) => void submit(event)}
      >
        <fieldset className="grid max-w-2xl gap-5" disabled={busy}>
          <div className="grid gap-1 sm:grid-cols-2 sm:gap-4">
            <div className="grid gap-1">
              <Label htmlFor="customer-contact-email">{c.email}</Label>
              <Input
                id="customer-contact-email"
                name="email"
                type="email"
                required
                maxLength={254}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="customer-contact-name">{c.name}</Label>
              <Input id="customer-contact-name" name="name" maxLength={160} />
            </div>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="customer-question-title">{c.subject}</Label>
            <Input
              id="customer-question-title"
              name="title"
              required
              minLength={3}
              maxLength={160}
            />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="customer-question-body">{c.question}</Label>
            <Textarea
              id="customer-question-body"
              name="description"
              rows={6}
              required
              maxLength={4000}
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div>
            <Button type="submit">{busy ? t.loading : c.log}</Button>
          </div>
        </fieldset>
      </form>
    </PageLayout>
  );
}
