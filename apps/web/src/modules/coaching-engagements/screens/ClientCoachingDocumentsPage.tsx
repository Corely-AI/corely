import { useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ListCoachingDocumentsOutputSchema,
  type CoachingClientDocumentKind,
} from "@corely/contracts";
import { Button, Input, Label, Skeleton } from "@corely/ui";
import { defaultApiBaseUrl } from "@corely/web-shared/lib/api-base-url";
import { ClientHistoryAssistant } from "../components/client-history-assistant";
import { useWorkspacePageTranslations } from "../translations/use-coaching-translations";

const filenames = {
  invoice: "invoice.pdf",
  agreement: "signed-agreement.pdf",
  preparation: "preparation-answers.pdf",
  debrief: "debrief-answers.pdf",
  bundle: "coaching-session-documents.pdf",
};

class DocumentRequestError extends Error {
  constructor(readonly status: number) {
    super("The requested coaching documents are unavailable.");
  }
}

async function post(url: string, input: unknown) {
  const response = await fetch(url, {
    method: "POST",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw new DocumentRequestError(response.status);
  }
  return response;
}

export default function ClientCoachingDocumentsPage() {
  const { t } = useTranslation();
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
  useWorkspacePageTranslations(workspaceSlug);

  const [refused, setRefused] = useState(false);
  async function postWithToken(path: string, input: object) {
    try {
      return await post(endpoint + path, { token, ...input });
    } catch (error) {
      // The link has expired. A later connection problem must not bring the page back.
      if (error instanceof DocumentRequestError && error.status === 404) {
        setRefused(true);
      }
      throw error;
    }
  }
  const documents = useQuery({
    queryKey: ["coaching-document-list", workspaceSlug, engagementId],
    retry: false,
    enabled: Boolean(token) && !refused,
    gcTime: 0,
    meta: { persist: false },
    queryFn: async () =>
      ListCoachingDocumentsOutputSchema.parse(await (await postWithToken("/list", {})).json()),
  });
  // Without a connection, the loaded page stays usable.
  const expired = refused || (documents.isError && !documents.data);
  const ask = async (question: string): Promise<unknown> =>
    (await postWithToken("/ask", { question })).json();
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
      <h1 className="text-2xl font-semibold">{t("coachingDocuments.title")}</h1>
      {token && documents.isLoading && (
        <div className="mt-6 space-y-4" role="status" aria-busy="true">
          <span className="sr-only">{t("coachingDocuments.loading")}</span>
          <Skeleton className="h-11 w-44 motion-reduce:animate-none" />
          <Skeleton className="h-60 w-full motion-reduce:animate-none" />
        </div>
      )}
      {token && expired && (
        <p className="mt-4" role="alert">
          {t("coachingDocuments.expired")}
        </p>
      )}
      {token && !expired && documents.data && (
        <section className="mt-6 space-y-4" aria-label={t("coachingDocuments.available")}>
          {documents.data.documents.length === 0 ? (
            <p>{t("coachingDocuments.preparing")}</p>
          ) : (
            <>
              <Button onClick={() => download.mutate("bundle")} disabled={download.isPending}>
                {t("coachingDocuments.downloadBundle")}
              </Button>
              <ul className="divide-y rounded-md border">
                {documents.data.documents.map((kind) => (
                  <li key={kind} className="flex items-center justify-between gap-2 p-3">
                    <span>{t("coachingDocuments.kinds." + kind)}</span>
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={t("coachingDocuments.downloadNamed", {
                        document: t("coachingDocuments.kinds." + kind),
                      })}
                      onClick={() => download.mutate(kind)}
                      disabled={download.isPending}
                    >
                      {t("coachingDocuments.download")}
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {download.isError && <p role="alert">{t("coachingDocuments.downloadError")}</p>}
          <Button variant="link" className="px-0" onClick={() => setToken("")}>
            {t("coachingDocuments.requestNewLink")}
          </Button>
        </section>
      )}
      {token && !expired && documents.data?.assistant && <ClientHistoryAssistant ask={ask} />}
      {(!token || expired) && (
        <form className="mt-6 space-y-4" onSubmit={requestLink}>
          <p>{t("coachingDocuments.emailInstructions")}</p>
          <div className="space-y-2">
            <Label htmlFor="coaching-documents-email">{t("coachingDocuments.emailLabel")}</Label>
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
            {t("coachingDocuments.sendLink")}
          </Button>
          {send.isSuccess && <p role="status">{t("coachingDocuments.sent")}</p>}
          {send.isError && <p role="alert">{t("coachingDocuments.sendError")}</p>}
        </form>
      )}
    </main>
  );
}
