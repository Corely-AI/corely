import { Card, CardContent, CardHeader, CardTitle } from "@corely/ui";
import type { ReactNode } from "react";
import type { FinanceMcpCopy } from "./finance-mcp-copy";

type RecordValue = Record<string, unknown>;

function isRecord(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function FinanceMcpReviewPreview({
  preview,
  copy,
  locale,
}: {
  preview: RecordValue;
  copy: FinanceMcpCopy;
  locale: string;
}) {
  const before = isRecord(preview.before) ? preview.before : undefined;
  const after = isRecord(preview.after) ? preview.after : preview;
  return (
    <div className={before ? "grid gap-4 lg:grid-cols-2" : "grid gap-4"}>
      {before && <PreviewCard title={copy.current} data={before} copy={copy} locale={locale} />}
      <PreviewCard title={copy.proposed} data={after} copy={copy} locale={locale} />
    </div>
  );
}

function PreviewCard({
  title,
  data,
  copy,
  locale,
}: {
  title: string;
  data: RecordValue;
  copy: FinanceMcpCopy;
  locale: string;
}) {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <PreviewFields value={data} copy={copy} locale={locale} />
      </CardContent>
    </Card>
  );
}

function PreviewFields({
  value,
  copy,
  locale,
  currency,
}: {
  value: RecordValue;
  copy: FinanceMcpCopy;
  locale: string;
  currency?: string;
}) {
  const fieldCurrency = typeof value.currency === "string" ? value.currency : currency;
  const labels: Readonly<Record<string, string>> = copy.fields;
  return (
    <dl className="divide-y divide-border text-sm">
      {Object.entries(value).map(([key, item]) => (
        <div
          key={key}
          className="grid min-w-0 gap-1 py-2 sm:grid-cols-[minmax(8rem,1fr)_minmax(0,2fr)] sm:gap-3"
        >
          <dt className="font-medium text-muted-foreground">
            {Object.prototype.hasOwnProperty.call(labels, key)
              ? labels[key]
              : key.replace(/([a-z0-9])([A-Z])/g, "$1 $2")}
          </dt>
          <dd className="min-w-0 whitespace-pre-wrap break-words">
            {renderValue(item, key, copy, locale, fieldCurrency)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function renderValue(
  value: unknown,
  field: string,
  copy: FinanceMcpCopy,
  locale: string,
  currency?: string
): ReactNode {
  if (isRecord(value)) {
    return <PreviewFields value={value} copy={copy} locale={locale} currency={currency} />;
  }
  if (Array.isArray(value)) {
    return value.length ? (
      <ol className="list-decimal space-y-3 ps-5">
        {value.map((item, index) => (
          <li key={index}>{renderValue(item, field, copy, locale, currency)}</li>
        ))}
      </ol>
    ) : (
      copy.none
    );
  }
  if (typeof value === "number") {
    if (field.endsWith("Cents") && currency && /^[A-Z]{3}$/.test(currency)) {
      // These fields express hundredths even for currencies whose display defaults round them.
      return new Intl.NumberFormat(locale, {
        style: "currency",
        currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(value / 100);
    }
    return value;
  }
  if (typeof value === "boolean") {
    return value ? copy.yes : copy.no;
  }
  if (typeof value === "string" && value.length) {
    if (/(?:Date|At)$/.test(field) && /^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value)) {
      const date = new Date(value.slice(0, 10) + "T00:00:00.000Z");
      if (!Number.isNaN(date.getTime())) {
        return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
          date
        );
      }
    }
    return value;
  }
  return copy.none;
}
