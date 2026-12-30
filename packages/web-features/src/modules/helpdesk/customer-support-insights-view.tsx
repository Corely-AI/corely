import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import type { CustomerSupportInsights, CustomerSupportTopic } from "@corely/contracts";
import { Button, Card, CardContent, CardHeader, CardTitle, LoadingSkeleton } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import { customerSupportPath, privateCustomerQuery } from "./customer-support-client";
import { customerSupportCopy, customerSupportStatusCopy } from "./customer-support-copy";
import type { CustomerSupportViewProps } from "./customer-support-page";
import { supportInsightCopy } from "./support-insight-copy";
import { isDenied } from "./ticket-list-shared";

const ticketPath = (ticketId: string) => `${customerSupportPath}/${encodeURIComponent(ticketId)}`;
const sourceKey = ({ ticketId, reviewRevision }: CustomerSupportInsights["articles"][number]) =>
  `${ticketId}:${reviewRevision}`;

export function CustomerSupportInsightsView({ client, scope, locale }: CustomerSupportViewProps) {
  const c = supportInsightCopy(locale);
  const t = customerSupportStatusCopy(locale);
  const report = useQuery({
    ...privateCustomerQuery,
    queryKey: ["customer-support-insights", scope],
    queryFn: ({ signal }) => client.insights(signal),
    refetchOnWindowFocus: "always",
  });
  const [articleIds, setArticleIds] = useState<Record<string, string>>({});
  const [copyStatus, setCopyStatus] = useState("");
  const creation = useMutation({
    mutationFn: (source: CustomerSupportInsights["articles"][number]) =>
      client.createKnowledgeDraft(source.ticketId, source.reviewRevision),
    onSuccess: (draft, source) =>
      setArticleIds((ids) => ({ ...ids, [sourceKey(source)]: draft.id })),
  });
  const engineering = useMutation({
    mutationFn: (topic: CustomerSupportTopic) => client.engineeringDraft(topic),
  });
  const reportData = report.isFetching || report.isError ? undefined : report.data;

  function refresh() {
    creation.reset();
    engineering.reset();
    setCopyStatus("");
    setArticleIds({});
    void report.refetch();
  }

  return (
    <PageLayout>
      <PageHeader
        title={c.title}
        subtitle={c.description}
        back={{ label: customerSupportCopy(locale).queue, to: customerSupportPath }}
      />
      {report.isFetching && <LoadingSkeleton variant="list" label={t.loading} />}
      {report.isError && (
        <div className="space-y-3" role="alert">
          <p>{isDenied(report.error) ? t.denied : t.loadFailed}</p>
          {!isDenied(report.error) && (
            <Button variant="outline" onClick={refresh}>
              {t.retry}
            </Button>
          )}
        </div>
      )}
      {reportData && !reportData.enabled && <p role="status">{c.off}</p>}
      {reportData?.enabled && (
        <div className="grid items-start gap-5 xl:grid-cols-2">
          {reportData.limited && (
            <p className="text-sm text-muted-foreground xl:col-span-2">{c.limited}</p>
          )}
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>{c.recurring}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {!reportData.topics.length && (
                <p className="text-sm text-muted-foreground">{c.emptyTopics}</p>
              )}
              <ul className="divide-y">
                {reportData.topics.map((group) => (
                  <li key={group.topic} className="space-y-2 py-4 first:pt-0 last:pb-0">
                    <h3 className="font-medium">
                      {c.topics[group.topic]} ({group.count})
                    </h3>
                    <div className="flex flex-wrap gap-x-3 gap-y-2">
                      {group.tickets.map((ticket) => (
                        <Link
                          key={ticket.ticketId}
                          className="text-sm text-primary underline"
                          to={ticketPath(ticket.ticketId)}
                        >
                          {ticket.code}
                        </Link>
                      ))}
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={engineering.isPending}
                      onClick={() => {
                        setCopyStatus("");
                        engineering.mutate(group.topic);
                      }}
                    >
                      {c.preview}
                    </Button>
                  </li>
                ))}
              </ul>
              {engineering.isError && <p role="alert">{c.sourceChanged}</p>}
              {engineering.isSuccess &&
                reportData.topics.some(({ topic }) => topic === engineering.variables) && (
                  <section
                    aria-label={c.draftHeading}
                    className="min-w-0 space-y-3 rounded-lg border p-4"
                  >
                    <h3 className="font-semibold">{c.draftHeading}</h3>
                    <p className="text-sm text-muted-foreground">{c.draftDescription}</p>
                    <h4 className="font-medium">{engineering.data.title}</h4>
                    <p className="text-sm">{engineering.data.description}</p>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        if (!navigator.clipboard) {
                          setCopyStatus(c.copyFailed);
                          return;
                        }
                        void navigator.clipboard
                          .writeText(`${engineering.data.title}\n\n${engineering.data.description}`)
                          .then(
                            () => setCopyStatus(c.copied),
                            () => setCopyStatus(c.copyFailed)
                          );
                      }}
                    >
                      {c.copy}
                    </Button>
                    {copyStatus && (
                      <p role="status" className="text-sm">
                        {copyStatus}
                      </p>
                    )}
                  </section>
                )}
            </CardContent>
          </Card>
          <Card className="min-w-0" role="region" aria-labelledby="support-insight-articles">
            <CardHeader>
              <CardTitle id="support-insight-articles">{c.articles}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {!reportData.articles.length && (
                <p className="text-sm text-muted-foreground">{c.emptyArticles}</p>
              )}
              <ul className="divide-y">
                {reportData.articles.map((source) => (
                  <li
                    key={source.ticketId}
                    className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="space-y-1">
                      <p className="text-sm font-medium">{c.topics[source.topic]}</p>
                      <Link
                        className="text-sm text-primary underline"
                        to={ticketPath(source.ticketId)}
                      >
                        {source.code}
                      </Link>
                    </div>
                    {articleIds[sourceKey(source)] ? (
                      <Button asChild variant="outline">
                        <Link to={`/knowledge/${articleIds[sourceKey(source)]}`}>
                          {c.articlesOpen}
                        </Link>
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={creation.isPending}
                        onClick={() => creation.mutate(source)}
                      >
                        {c.create}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
              {creation.isError && (
                <p role="alert">{isDenied(creation.error) ? c.noKnowledge : c.sourceChanged}</p>
              )}
              {(creation.isError || engineering.isError) && (
                <Button variant="link" onClick={refresh}>
                  {t.retry}
                </Button>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </PageLayout>
  );
}
