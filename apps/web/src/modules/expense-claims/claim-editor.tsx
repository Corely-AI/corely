import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Camera, Paperclip } from "lucide-react";
import {
  EXPENSE_CLAIM_CATEGORIES,
  ExpenseClaimCategorySchema,
  ExpenseClaimReceiptMediaTypeSchema,
  MAX_EXPENSE_CLAIM_RECEIPTS,
  MAX_EXPENSE_CLAIM_RECEIPT_BYTES,
  isExpenseMealCategory,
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
import { MealCustomerReference } from "@corely/web-features/modules/expenses";
import { ClaimAllocationFields } from "./claim-allocation-fields";
import {
  emptyForm,
  missingFields,
  sameDraft,
  toDraft,
  toForm,
  type ClaimForm,
} from "./claim-draft";
import { claimErrorText, statusOf, type ClaimsCopy } from "./claims-copy";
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
  const cameraInput = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>();
  const savedDuringUpload = useRef<ExpenseClaim>();
  const uploading = useRef<{ file: File; base: ExpenseClaim; result?: ExpenseClaim }>();
  useEffect(() => {
    if (!selectedFile) {
      setPreviewUrl(undefined);
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedFile]);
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
  const isMeal = isExpenseMealCategory(form.category);
  const currencies: string[] = [...new Set<string>([...DEFAULT_CURRENCY_CODES, form.currency])];

  /** Save pending edits first, so the next command always acts on what is on screen. */
  async function persist(next: ExpenseClaimDraft, publish = true) {
    const current = savedDuringUpload.current ?? claim;
    const saved =
      current?.draft && sameDraft(next, current.draft)
        ? current
        : await commands.withKey(["save", current?.id, current?.version, next], (key) =>
            current ? client.save(current.id, current.version, next, key) : client.create(next, key)
          );
    if (publish) {
      savedDuringUpload.current = undefined;
      if (saved !== claim) {
        onChanged(saved);
      }
    } else {
      savedDuringUpload.current = saved;
    }
    return saved;
  }

  function withDraft(
    work: (draft: ExpenseClaimDraft) => Promise<string>,
    describe = claimErrorText
  ) {
    if (!draft) {
      commands.fail(copy.errors.amount);
      return;
    }
    void commands.run(() => work(draft), describe);
  }

  function selectReceipt(event: ChangeEvent<HTMLInputElement>) {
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
    commands.reset();
    setSelectedFile(file);
  }

  function uploadReceipt() {
    if (!selectedFile) {
      return;
    }
    const file = selectedFile;
    withDraft(
      async (next) => {
        const previous = uploading.current;
        if (previous && previous.file !== file) {
          // A lost upload response can leave the receipt committed at a newer claim version.
          savedDuringUpload.current = await client.get(previous.base.id);
          uploading.current = undefined;
        }
        const attempt =
          uploading.current?.file === file
            ? uploading.current
            : { file, base: await persist(next, false) };
        uploading.current = attempt;
        if (!attempt.result) {
          const base64 = await readBase64(file);
          const { id, version } = attempt.base;
          attempt.result = await commands.withKey(
            ["attach", id, version, file.name, file.size, file.lastModified],
            (key) => client.attach(id, version, file, base64, key)
          );
        }
        savedDuringUpload.current = attempt.result;
        await persist(next);
        uploading.current = undefined;
        setSelectedFile(null);
        return copy.receiptAdded;
      },
      (error, labels) =>
        statusOf(error) >= 500 || !statusOf(error)
          ? labels.retryUpload
          : claimErrorText(error, labels)
    );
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
    } else if (
      isMeal &&
      options.data?.requireMealParticipants &&
      !draft.mealDetails?.participants
    ) {
      commands.fail(copy.errors.mealParticipants);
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
                    set({
                      category: category.success ? category.data : null,
                      mealDetails: undefined,
                    });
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
              {isMeal && (
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="claim-participants">{copy.mealParticipants}</Label>
                  <Textarea
                    id="claim-participants"
                    maxLength={500}
                    required={options.data?.requireMealParticipants}
                    value={form.mealDetails?.participants ?? ""}
                    onChange={(event) =>
                      set({
                        mealDetails: {
                          ...form.mealDetails,
                          participants: event.target.value.trim() ? event.target.value : undefined,
                        },
                      })
                    }
                  />
                </div>
              )}
              {form.category === "MEALS_CLIENT_ENTERTAINMENT" && (
                <div className="sm:col-span-2">
                  <MealCustomerReference
                    value={form.mealDetails?.customerPartyId}
                    onChange={(customerPartyId) =>
                      set({
                        mealDetails: { ...form.mealDetails, customerPartyId },
                      })
                    }
                  />
                </div>
              )}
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
                data-testid="claim-receipt-file"
                type="file"
                className="hidden"
                accept={ExpenseClaimReceiptMediaTypeSchema.options.join(",")}
                onChange={selectReceipt}
              />
              <input
                ref={cameraInput}
                data-testid="claim-receipt-camera"
                type="file"
                accept="image/jpeg,image/png"
                capture="environment"
                className="hidden"
                onChange={selectReceipt}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  aria-describedby="claim-receipts-hint"
                  disabled={receipts.length >= MAX_EXPENSE_CLAIM_RECEIPTS}
                  onClick={() => fileInput.current?.click()}
                >
                  <Paperclip className="size-4" aria-hidden="true" />
                  {selectedFile ? copy.replaceReceipt : copy.addReceipt}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={receipts.length >= MAX_EXPENSE_CLAIM_RECEIPTS}
                  onClick={() => cameraInput.current?.click()}
                >
                  <Camera className="size-4" aria-hidden="true" />
                  {copy.capturePhoto}
                </Button>
              </div>
              {selectedFile && (
                <div className="space-y-3 rounded-md border p-3">
                  {previewUrl && selectedFile.type.startsWith("image/") && (
                    <img
                      src={previewUrl}
                      alt={selectedFile.name}
                      className="max-h-52 max-w-full rounded object-contain"
                    />
                  )}
                  {previewUrl && selectedFile.type === "application/pdf" && (
                    <a
                      className="break-all underline"
                      href={previewUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {selectedFile.name}
                    </a>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" onClick={uploadReceipt}>
                      {copy.uploadReceipt}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        setSelectedFile(null);
                        commands.reset();
                      }}
                    >
                      {copy.discardSelection}
                    </Button>
                  </div>
                </div>
              )}
              {claim && options.data?.receiptReading && (
                <ReceiptReading
                  {...{ client, claim, form, copy, locale, commands }}
                  onApply={set}
                />
              )}
              {!receipts.length && !selectedFile && (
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
          <Button type="submit" disabled={Boolean(selectedFile)}>
            {copy.submit}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!dirty || Boolean(selectedFile)}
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
