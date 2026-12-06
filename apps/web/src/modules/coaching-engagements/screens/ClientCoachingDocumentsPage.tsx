import { useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ListCoachingDocumentsOutputSchema,
  type CoachingClientDocumentKind,
} from "@corely/contracts";
import { Button, Input, Label, Skeleton } from "@corely/ui";
import { defaultApiBaseUrl } from "@corely/web-shared/lib/api-base-url";

const labels = {
  invoice: "Invoice",
  agreement: "Original signed agreement",
  preparation: "Preparation answers",
  debrief: "Debrief answers",
};
const filenames = {
  invoice: "invoice.pdf",
  agreement: "signed-agreement.pdf",
  preparation: "preparation-answers.pdf",
  debrief: "debrief-answers.pdf",
  bundle: "coaching-session-documents.pdf",
};

async function post(url: string, input: unknown) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw new Error("The requested coaching documents are unavailable.");
  }
  return response;
}

export default function ClientCoachingDocumentsPage() {
  const { workspaceSlug = "", engagementId = "" } = useParams();
  const endpoint =
    defaultApiBaseUrl.replace(/\/$/, "") +
    "/w/" +
    encodeURIComponent(workspaceSlug) +
    "/public/coaching-documents/" +
    encodeURIComponent(engagementId);
  const [token, setToken] = useState(() => {
    const fragment = window.location.hash.slice(1);
    if (!fragment) {
      return "";
    }
    history.replaceState(history.state, "", window.location.pathname + window.location.search);
    return /^[a-f0-9]{64}$/.test(fragment) ? fragment : "";
  });
  const [email, setEmail] = useState("");

  const documents = useQuery({
    queryKey: ["coaching-document-list", workspaceSlug, engagementId],
    retry: false,
    enabled: Boolean(token),
    gcTime: 0,
    queryFn: async () => {
      const response = await post(endpoint + "/list", { token });
      return ListCoachingDocumentsOutputSchema.parse(await response.json());
    },
  });
  const send = useMutation({
    mutationFn: () => post(endpoint + "/request-link", { email }),
  });
  const download = useMutation({
    mutationFn: async (kind: CoachingClientDocumentKind | "bundle") => {
      const response = await post(endpoint + "/download", { token, kind });
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filenames[kind];
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    },
  });

  function requestLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    send.mutate();
  }

  return (
    <main className="mx-auto my-12 w-full max-w-xl px-5">
      <h1 className="text-2xl font-semibold">Coaching session documents</h1>
      {token && documents.isLoading && (
        <div className="mt-6 space-y-4" role="status" aria-busy="true">
          <span className="sr-only">Loading your documents…</span>
          <Skeleton className="h-11 w-44 motion-reduce:animate-none" />
          <Skeleton className="h-60 w-full motion-reduce:animate-none" />
        </div>
      )}
      {token && documents.isError && (
        <p className="mt-4" role="alert">
          This link is unavailable or has expired. Request a fresh link below.
        </p>
      )}
      {token && documents.data && (
        <section className="mt-6 space-y-4" aria-label="Available documents">
          {documents.data.documents.length === 0 ? (
            <p>Your session documents are still being prepared. Check again later.</p>
          ) : (
            <>
              <Button onClick={() => download.mutate("bundle")} disabled={download.isPending}>
                Download PDF bundle
              </Button>
              <ul className="divide-y rounded-md border">
                {documents.data.documents.map((kind) => (
                  <li key={kind} className="flex items-center justify-between gap-2 p-3">
                    <span>{labels[kind]}</span>
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={"Download " + labels[kind].toLowerCase()}
                      onClick={() => download.mutate(kind)}
                      disabled={download.isPending}
                    >
                      Download
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {download.isError && (
            <p role="alert">The download failed. Try again or request a fresh link.</p>
          )}
          <Button variant="link" className="px-0" onClick={() => setToken("")}>
            Request a fresh link
          </Button>
        </section>
      )}
      {(!token || documents.isError) && (
        <form className="mt-6 space-y-4" onSubmit={requestLink}>
          <p>Enter the email address you used to book this session.</p>
          <div className="space-y-2">
            <Label htmlFor="coaching-documents-email">Email address</Label>
            <Input
              id="coaching-documents-email"
              autoComplete="email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              maxLength={254}
            />
          </div>
          <Button type="submit" disabled={send.isPending}>
            Email me a link
          </Button>
          {send.isSuccess && (
            <p role="status">If this email matches the booking, a link will arrive shortly.</p>
          )}
          {send.isError && <p role="alert">The request failed. Try again shortly.</p>}
        </form>
      )}
    </main>
  );
}
