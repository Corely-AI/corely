import { useRef, useState, type ChangeEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Paperclip } from "lucide-react";
import {
  EXPENSE_CLAIM_CATEGORIES,
  ExpenseClaimCategorySchema,
  ExpenseClaimReceiptMediaTypeSchema,
  MAX_EXPENSE_CLAIM_RECEIPTS,
  MAX_EXPENSE_CLAIM_RECEIPT_BYTES,
  type ExpenseClaim,
  type ExpenseClaimDraft,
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
import { DEFAULT_CURRENCY_CODES } from "@corely/web-shared/shared/lib/currency";
import { formatMinorUnitMoney } from "@corely/web-shared/shared/lib/formatters";
import { ClaimAllocationFields } from "./claim-allocation-fields";
import {
  emptyForm,
  missingFields,
  sameDraft,
  toDraft,
  toForm,
  type ClaimForm,
} from "./claim-draft";
import type { ClaimsCopy } from "./claims-copy";
import { ReceiptList } from "./claims-shared";
import { ReceiptReading } from "./claim-suggestions";
import type { ClaimsClient } from "./expense-claims-api";
import type { ClaimCommands } from "./use-claims";

async function readBase64(file: File) {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  return url.slice(url.indexOf(",") + 1);
}

const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

export function ClaimEditor({
  client,
  scopeKey,
  claim,
  defaultCurrency,
  copy,
  locale,
  commands,
  onChanged,
}: {
  client: ClaimsClient;
  scopeKey: readonly unknown[];
  claim: ExpenseClaim | undefined;
  defaultCurrency: string | undefined;
  copy: ClaimsCopy;
  locale: string;
  commands: ClaimCommands;
  onChanged: (claim: ExpenseClaim) => void;
}) {
  const [form, setForm] = useState<ClaimForm>(() =>
    claim?.draft ? toForm(claim.draft) : emptyForm(defaultCurrency)
  );
  const [confirm, setConfirm] = useState<"submit" | "withdraw" | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const options = useQuery({
    queryKey: [...scopeKey, "options"],
    queryFn: ({ signal }) => client.options(signal),
    meta: { persist: false },
  });
  const draft = toDraft(form);
  const dirty = !claim?.draft || !draft || !sameDraft(draft, claim.draft);
  const receipts = claim?.receipts ?? [];
  const limit = options.data?.limits.find(({ currency }) => currency === form.currency);
  const exceeded = limit && (draft?.amountCents ?? 0) > limit.amountCents ? limit : undefined;
  const set = (patch: Partial<ClaimForm>) => setForm((current) => ({ ...current, ...patch }));
  const currencies: string[] = [...new Set<string>([...DEFAULT_CURRENCY_CODES, form.currency])];

  /** Save pending edits first, so the next command always acts on what is on screen. */
  async function persist(next: ExpenseClaimDraft) {
    if (claim && !dirty) {
      return claim;
    }
    const saved = await commands.withKey(["save", claim?.id, claim?.version, next], (key) =>
      claim ? client.save(claim.id, claim.version, next, key) : client.create(next, key)
    );
    onChanged(saved);
    return saved;
  }

  function withDraft(work: (draft: ExpenseClaimDraft) => Promise<string>) {
    if (!draft) {
      commands.fail(copy.errors.amount);
      return;
    }
    void commands.run(() => work(draft));
  }

  function attach(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    if (
      !ExpenseClaimReceiptMediaTypeSchema.safeParse(file.type).success ||
      !file.size ||
      file.size > MAX_EXPENSE_CLAIM_RECEIPT_BYTES
    ) {
      commands.fail(copy.errors.file);
      return;
    }
    withDraft(async (next) => {
      const base64 = await readBase64(file);
      const saved = await persist(next);
      onChanged(
        await commands.withKey(
          ["attach", saved.id, saved.version, file.name, file.size, file.lastModified],
          (key) => client.attach(saved.id, saved.version, file, base64, key)
        )
      );
      return copy.receiptAdded;
    });
  }

  function askSubmit() {
    if (!draft) {
      commands.fail(copy.errors.amount);
      return;
    }
    const labels: Record<string, string> = {
      merchant: copy.merchant,
      expenseDate: copy.date,
      amountCents: copy.amount,
      category: copy.category,
      purpose: copy.purpose,
      paidPersonally: copy.paidPersonally,
    };
    const missing = missingFields(draft).map((field) => labels[field] ?? field);
    if (missing.length) {
      commands.fail(`${copy.errors.incomplete} ${missing.join(", ")}`);
    } else if (!receipts.length && !draft.missingReceiptReason) {
      commands.fail(copy.errors.receiptRequired);
    } else if (exceeded && !draft.overLimitReason) {
      commands.fail(copy.errors.overLimit);
    } else {
      commands.reset();
      setConfirm("submit");
    }
  }

  const submit = () =>
    withDraft(async (next) => {
      const saved = await persist(next);
      onChanged(
        await commands.withKey(["submit", saved.id, saved.version], (key) =>
          client.transition(saved.id, "submit", saved.version, key)
        )
      );
      return copy.submitted;
    });

  const withdraw = () => {
    if (!claim) {
      return;
    }
    void commands.run(async () => {
      onChanged(
        await commands.withKey(["withdraw", claim.id, claim.version], (key) =>
          client.transition(claim.id, "withdraw", claim.version, key)
        )
      );
      return copy.withdrawn;
    });
  };

  return (
    <form
      className="space-y-5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        askSubmit();
      }}
    >
      <fieldset disabled={commands.pending} className="min-w-0 space-y-5">
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Card>
            <CardHeader>
              <CardTitle>{copy.details}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-5 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="claim-merchant">{copy.merchant}</Label>
                <Input
                  id="claim-merchant"
                  maxLength={160}
                  value={form.merchant}
                  onChange={(event) => set({ merchant: event.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="claim-date">{copy.date}</Label>
                <Input
                  id="claim-date"
                  type="date"
                  value={form.expenseDate ?? ""}
                  onChange={(event) => set({ expenseDate: event.target.value || null })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="claim-amount">{copy.amount}</Label>
                <Input
                  id="claim-amount"
                  inputMode="decimal"
                  autoComplete="off"
                  aria-invalid={Boolean(form.amount) && !draft}
                  value={form.amount}
                  onChange={(event) => set({ amount: event.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="claim-currency">{copy.currency}</Label>
                <select
                  id="claim-currency"
                  className={selectClass}
                  value={form.currency}
                  onChange={(event) => set({ currency: event.target.value })}
                >
                  {currencies.map((code) => (
                    <option key={code}>{code}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="claim-category">{copy.category}</Label>
                <select
                  id="claim-category"
                  className={selectClass}
                  value={form.category ?? ""}
                  onChange={(event) => {
                    const category = ExpenseClaimCategorySchema.safeParse(event.target.value);
                    set({ category: category.success ? category.data : null });
                  }}
                >
                  <option value="">{copy.chooseCategory}</option>
                  {EXPENSE_CLAIM_CATEGORIES.map((category) => (
                    <option key={category} value={category}>
                      {copy.categories[category]}
                    </option>
                  ))}
                </select>
              </div>
              <ClaimAllocationFields
                options={options.data?.allocations ?? []}
                value={form.allocation}
                onChange={(allocation) => set({ allocation })}
              />
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="claim-purpose">{copy.purpose}</Label>
                <Textarea
                  id="claim-purpose"
                  maxLength={500}
                  aria-describedby="claim-purpose-hint"
                  value={form.purpose}
                  onChange={(event) => set({ purpose: event.target.value })}
                />
                <p id="claim-purpose-hint" className="text-sm text-muted-foreground">
                  {copy.purposeHint}
                </p>
              </div>
              {exceeded && (
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="claim-over-limit">{copy.overLimit}</Label>
                  <Textarea
                    id="claim-over-limit"
                    maxLength={500}
                    aria-describedby="claim-over-limit-hint"
                    value={form.overLimitReason}
                    onChange={(event) => set({ overLimitReason: event.target.value })}
                  />
                  <p id="claim-over-limit-hint" className="text-sm text-muted-foreground">
                    {copy.overLimitHint}{" "}
                    {formatMinorUnitMoney(exceeded.amountCents, locale, exceeded.currency)}
                  </p>
                </div>
              )}
              <div className="flex items-start gap-3 sm:col-span-2">
                <Checkbox
                  id="claim-paid"
                  className="mt-0.5"
                  aria-describedby="claim-paid-hint"
                  checked={form.paidPersonally}
                  onCheckedChange={(checked) => set({ paidPersonally: checked === true })}
                />
                <div className="space-y-1">
                  <Label htmlFor="claim-paid">{copy.paidPersonally}</Label>
                  <p id="claim-paid-hint" className="text-sm text-muted-foreground">
                    {copy.paidPersonallyHint}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{copy.receipts}</CardTitle>
              <p id="claim-receipts-hint" className="text-sm text-muted-foreground">
                {copy.receiptsHint}
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              {claim ? (
                <ReceiptList
                  client={client}
                  claimId={claim.id}
                  receipts={receipts}
                  copy={copy}
                  locale={locale}
                  commands={commands}
                  onRemove={(receipt) =>
                    withDraft(async (next) => {
                      const saved = await persist(next);
                      onChanged(
                        await commands.withKey(
                          ["remove-receipt", saved.id, saved.version, receipt.id],
                          (key) => client.removeReceipt(saved.id, saved.version, receipt.id, key)
                        )
                      );
                      return copy.receiptRemoved;
                    })
                  }
                />
              ) : (
                <p className="text-sm text-muted-foreground">{copy.noReceipts}</p>
              )}
              <input
                ref={fileInput}
                type="file"
                className="hidden"
                accept={ExpenseClaimReceiptMediaTypeSchema.options.join(",")}
                onChange={attach}
              />
              <Button
                type="button"
                variant="outline"
                aria-describedby="claim-receipts-hint"
                disabled={receipts.length >= MAX_EXPENSE_CLAIM_RECEIPTS}
                onClick={() => fileInput.current?.click()}
              >
                <Paperclip className="size-4" aria-hidden="true" />
                {copy.addReceipt}
              </Button>
              {claim && options.data?.receiptReading && (
                <ReceiptReading
                  {...{ client, claim, form, copy, locale, commands }}
                  onApply={set}
                />
              )}
              {!receipts.length && (
                <div className="space-y-2">
                  <Label htmlFor="claim-missing">{copy.missingReceipt}</Label>
                  <Textarea
                    id="claim-missing"
                    maxLength={500}
                    aria-describedby="claim-missing-hint"
                    value={form.missingReceiptReason}
                    onChange={(event) => set({ missingReceiptReason: event.target.value })}
                  />
                  <p id="claim-missing-hint" className="text-sm text-muted-foreground">
                    {copy.missingReceiptHint}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit">{copy.submit}</Button>
          <Button
            type="button"
            variant="outline"
            disabled={!dirty}
            onClick={() =>
              withDraft(async (next) => {
                await persist(next);
                return copy.saved;
              })
            }
          >
            {copy.save}
          </Button>
          {claim?.actions.canWithdraw && (
            <Button type="button" variant="ghost" onClick={() => setConfirm("withdraw")}>
              {copy.withdraw}
            </Button>
          )}
          {claim && dirty && <span className="text-sm text-muted-foreground">{copy.unsaved}</span>}
        </div>
      </fieldset>
      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm === "withdraw" ? copy.withdrawTitle : copy.submitTitle}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "withdraw" ? copy.withdrawBody : copy.submitBody}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {confirm === "submit" && draft?.amountCents && (
            <p className="font-medium">
              {draft.merchant} · {formatMinorUnitMoney(draft.amountCents, locale, draft.currency)}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>{copy.cancel}</AlertDialogCancel>
            <AlertDialogAction onClick={() => (confirm === "withdraw" ? withdraw() : submit())}>
              {confirm === "withdraw" ? copy.withdraw : copy.submit}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}
