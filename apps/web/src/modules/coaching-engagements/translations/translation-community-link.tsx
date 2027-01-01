import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { CorelyLocale } from "@corely/contracts";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label } from "@corely/ui";
import { coachingApi } from "@/lib/coaching-api";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";

/** The link is shown once: the server keeps only a fingerprint of it. */
export function TranslationCommunityLink({
  locale,
  active,
  onChanged,
}: {
  locale: CorelyLocale;
  active: boolean;
  onChanged: () => Promise<unknown>;
}) {
  const copy = useUiCopy("ui.coaching-translations");
  const [copied, setCopied] = useState(false);
  const create = useMutation({
    mutationFn: () => coachingApi.createTranslationLink(locale),
    onSuccess: async () => {
      setCopied(false);
      await onChanged();
    },
  });
  const revoke = useMutation({
    mutationFn: () => coachingApi.revokeTranslationLink(locale),
    onSuccess: async () => {
      create.reset();
      await onChanged();
    },
  });
  const pending = create.isPending || revoke.isPending;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{copy("link-title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-muted-foreground">{copy("link-help")}</p>
        {create.data ? (
          <div className="space-y-2">
            <Label htmlFor="translation-link">{copy("link-label")}</Label>
            <div className="flex flex-wrap gap-2">
              <Input
                id="translation-link"
                className="min-w-40 flex-1"
                readOnly
                value={create.data}
                onFocus={(event) => event.currentTarget.select()}
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  void navigator.clipboard.writeText(create.data).then(
                    () => setCopied(true),
                    () => document.getElementById("translation-link")?.focus()
                  );
                }}
              >
                {copy(copied ? "link-copied" : "link-copy")}
              </Button>
            </div>
            <p>{copy("link-once")}</p>
          </div>
        ) : (
          <p>{copy(active ? "link-active" : "link-inactive")}</p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={pending} onClick={() => create.mutate()}>
            {copy(active ? "link-replace" : "link-create")}
          </Button>
          {active && (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => revoke.mutate()}
            >
              {copy("link-revoke")}
            </Button>
          )}
        </div>
        {(create.isError || revoke.isError) && (
          <p role="alert" className="text-destructive">
            {copy("save-error")}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
