import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ScanText } from "lucide-react";
import {
  currencyMinorUnitDigits,
  type ExpenseClaim,
  type ExpenseClaimReading,
} from "@corely/contracts";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Label,
} from "@corely/ui";
import { formatMinorUnitMoney } from "@corely/web-shared/shared/lib/formatters";
import { formatMinorUnitDecimal } from "@corely/web-shared/shared/lib/money-amount";
import type { ClaimForm } from "./claim-draft";
import { formatLocalDate, type ClaimsCopy } from "./claims-copy";
import { ClaimStatusBadge } from "./claims-shared";
import type { ClaimsClient } from "./expense-claims-api";
import type { ClaimCommands } from "./use-claims";

type Suggestion = {
  field: "merchant" | "expenseDate" | "total" | "category";
  label: string;
  text: string;
  evidence: string | null;
  needsCheck: boolean;
  patch: Partial<ClaimForm>;
  /** The form already holds another value that would be replaced. */
  replaces: boolean;
};

function toSuggestions(
  reading: ExpenseClaimReading,
  form: ClaimForm,
  copy: ClaimsCopy,
  locale: string
): Suggestion[] {
  const { merchant, expenseDate, total, category } = reading;
  const suggestions: Suggestion[] = [];
  const add = (
    field: Suggestion["field"],
    label: string,
    text: string,
    source: { evidence?: string | null; needsCheck?: boolean },
    patch: Partial<ClaimForm>
  ) => {
    const entries = Object.entries(patch) as Array<[keyof ClaimForm, unknown]>;
    if (entries.every(([key, value]) => form[key] === value)) {
      return;
    }
    suggestions.push({
      field,
      label,
      text,
      evidence: source.evidence ?? null,
      needsCheck: source.needsCheck !== false,
      patch,
      // The currency always has a value, so only a typed amount counts for the total.
      replaces: Boolean(field === "total" ? form.amount : form[field]),
    });
  };
  if (merchant) {
    add("merchant", copy.merchant, merchant.value, merchant, { merchant: merchant.value });
  }
  if (expenseDate) {
    const { value } = expenseDate;
    add("expenseDate", copy.date, formatLocalDate(value, locale), expenseDate, {
      expenseDate: value,
    });
  }
  if (total) {
    const { amountCents, currency } = total.value;
    add("total", copy.amount, formatMinorUnitMoney(amountCents, locale, currency), total, {
      amount: formatMinorUnitDecimal(amountCents, currencyMinorUnitDigits(currency)),
      currency,
    });
  }
  if (category) {
    add("category", copy.category, copy.categories[category.value], category, {
      category: category.value,
    });
  }
  return suggestions;
}

/** Reads one receipt on request. Chosen values only fill the form; saving stays a separate step. */
export function ReceiptReading({
  client,
  claim,
  form,
  copy,
  locale,
  commands,
  onApply,
}: {
  client: ClaimsClient;
  claim: ExpenseClaim;
  form: ClaimForm;
  copy: ClaimsCopy;
  locale: string;
  commands: ClaimCommands;
  onApply: (patch: Partial<ClaimForm>) => void;
}) {
  const [reading, setReading] = useState<ExpenseClaimReading | null>(null);
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const receipt = claim.receipts.find(({ id }) => id === reading?.receiptId);
  const suggestions = reading && receipt ? toSuggestions(reading, form, copy, locale) : [];
  // Uncertain values and values that replace something start unselected.
  const isChosen = ({ field, needsCheck, replaces }: Suggestion) =>
    chosen[field] ?? (!needsCheck && !replaces);
  const selected = suggestions.filter(isChosen);

  const read = (receiptId: string) =>
    void commands.run(async () => {
      setReading(null);
      setChosen({});
      const next = await client.readReceipt(claim.id, receiptId);
      setReading(next);
      const found = next.merchant || next.expenseDate || next.total || next.category;
      return found ? copy.readingDone : copy.readingEmpty;
    });

  if (!claim.receipts.length) {
    return null;
  }
  return (
    <section className="space-y-3 border-t border-border pt-4" aria-labelledby="claim-reading">
      <h4 id="claim-reading" className="text-sm font-medium">
        {copy.reading}
      </h4>
      <p className="text-sm text-muted-foreground">{copy.readingHint}</p>
      <div className="flex flex-wrap gap-2">
        {claim.receipts.map(({ id, name }) => (
          <Button
            key={id}
            type="button"
            size="sm"
            variant="outline"
            className="h-auto max-w-full whitespace-normal py-1.5 text-left"
            onClick={() => read(id)}
          >
            <ScanText className="size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">
              {copy.readReceipt} {name}
            </span>
          </Button>
        ))}
      </div>
      {receipt && suggestions.length > 0 && (
        <div className="space-y-3 rounded-md border border-border p-3">
          <p className="break-words text-sm">
            {copy.readingFrom} <span className="font-medium">{receipt.name}</span>.{" "}
            {copy.readingCompare}
          </p>
          <ul className="space-y-3">
            {suggestions.map((suggestion) => {
              const { field, label, text, evidence, needsCheck, replaces } = suggestion;
              return (
                <li key={field} className="flex items-start gap-3">
                  <Checkbox
                    id={`reading-${field}`}
                    className="mt-0.5"
                    aria-describedby={`reading-${field}-source`}
                    checked={isChosen(suggestion)}
                    onCheckedChange={(checked) =>
                      setChosen((current) => ({ ...current, [field]: checked === true }))
                    }
                  />
                  <div className="min-w-0 space-y-1">
                    <Label htmlFor={`reading-${field}`} className="break-words">
                      {label}: {text}
                    </Label>
                    <p
                      id={`reading-${field}-source`}
                      className="break-words text-sm text-muted-foreground"
                    >
                      {evidence ? `${copy.readingSource} “${evidence}”` : copy.readingNoSource}
                      {replaces && ` · ${copy.readingReplaces}`}
                    </p>
                    {needsCheck && <Badge variant="warning">{copy.readingCheck}</Badge>}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              disabled={!selected.length}
              onClick={() => {
                onApply(Object.assign({}, ...selected.map(({ patch }) => patch)));
                setReading(null);
                commands.notify(copy.readingApplied);
              }}
            >
              {copy.readingApply}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setReading(null);
                commands.reset();
              }}
            >
              {copy.readingDiscard}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

/** Other claims this person may open that could be about the same expense. Only a hint. */
export function PossibleDuplicates({
  client,
  scopeKey,
  claim,
  from,
  copy,
  locale,
}: {
  client: ClaimsClient;
  scopeKey: readonly unknown[];
  claim: ExpenseClaim;
  from: string;
  copy: ClaimsCopy;
  locale: string;
}) {
  const record = useQuery({
    queryKey: [...scopeKey, "duplicates", claim.id, claim.version],
    queryFn: ({ signal }) => client.duplicates(claim.id, signal),
    enabled: claim.status !== "WITHDRAWN",
    retry: 1,
    meta: { persist: false },
  });
  if (record.isError) {
    return <p className="text-sm text-muted-foreground">{copy.duplicatesFailed}</p>;
  }
  if (!record.data?.items.length) {
    return null;
  }
  return (
    <Card role="region" aria-labelledby="claim-duplicates">
      <CardHeader>
        <CardTitle id="claim-duplicates">{copy.duplicates}</CardTitle>
        <p className="text-sm text-muted-foreground">{copy.duplicatesHint}</p>
      </CardHeader>
      <CardContent>
        <ul className="divide-y divide-border rounded-md border border-border">
          {record.data.items.map((item) => (
            <li
              key={item.claimId}
              className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"
            >
              <div className="min-w-0 space-y-1">
                <p className="break-words">
                  <Link
                    className="font-medium text-primary underline underline-offset-4"
                    to={`/expenses/claims/${item.claimId}`}
                    state={{ from }}
                  >
                    {item.merchant || copy.noMerchant}
                  </Link>{" "}
                  · {item.employeeName} · {formatLocalDate(item.expenseDate, locale)}
                  {item.amountCents !== null &&
                    ` · ${formatMinorUnitMoney(item.amountCents, locale, item.currency)}`}
                </p>
                <p className="text-muted-foreground">
                  {item.reasons.map((reason) => copy.duplicateReasons[reason]).join(" · ")}
                </p>
              </div>
              <ClaimStatusBadge status={item.status} copy={copy} />
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
