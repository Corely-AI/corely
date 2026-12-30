import {
  SpendSafetyPanel,
  useSpendSafety,
} from "@corely/web-shared/shared/components/spend-safety-panel";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { normalizeError } from "@corely/api-client";
import {
  CompanyReceiptPaymentMethodSchema,
  CurrencyCodeSchema,
  EXPENSE_CLAIM_CATEGORIES,
  currencyMinorUnitDigits,
  expenseReceiptAmountScale,
  isExpenseMealCategory,
  type ExpenseReceiptDraft,
  type ExpenseReceiptDraftFields,
} from "@corely/contracts";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Textarea,
} from "@corely/ui";
import { expenseReceiptEmailApi } from "@corely/web-shared/lib/expense-receipt-email-api";
import { workspacesApi } from "@corely/web-shared/shared/workspaces/workspaces-api";
import { ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { DE_EXPENSE_CATEGORIES } from "./expense-form.config";
import { MealCustomerReference } from "./meal-customer-reference";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import {
  formatMinorUnitDecimal,
  parseMinorUnitDecimal,
} from "@corely/web-shared/shared/lib/money-amount";
import { Link } from "react-router-dom";

type Props = {
  draft: ExpenseReceiptDraft;
  workspaceId: string;
  canReview: boolean;
  onChange(draft: ExpenseReceiptDraft): void;
};

const blank = (value: string) => value.trim() || null;

const captureCategories = EXPENSE_CLAIM_CATEGORIES.filter(
  (category) => category !== "meals" && category !== "GIFTS_BUSINESS_PARTNER"
).map((value) => ({
  value,
  labelKey:
    value === "MEALS_CLIENT_ENTERTAINMENT" || value === "MEALS_TEAM_EMPLOYEE"
      ? `expenses.capture.${value}`
      : `expenses.categories.${value}`,
}));

export function ReceiptDraftForm({ draft, workspaceId, canReview, onChange }: Props) {
  const { t } = useTranslation();
  const { activeWorkspace } = useWorkspace();
  const companyCapture = draft.companyReceipt !== undefined;
  const [companyReceipt, setCompanyReceipt] = useState(draft.companyReceipt);
  const settings = useQuery({
    queryKey: ["expense-receipt-capture-settings", workspaceId],
    queryFn: expenseReceiptEmailApi.settings,
    enabled: companyCapture && !draft.submittedExpenseId,
    retry: false,
  });
  const [fields, setFields] = useState<{
    merchant: string;
    expenseDate: string;
    amount?: string;
    currency?: string;
    category: string;
  }>({
    merchant: draft.merchant ?? "",
    expenseDate: draft.expenseDate ?? "",
    category: draft.category ?? "",
  });
  const spendSafety = useSpendSafety(
    `/expense-receipts/${encodeURIComponent(draft.id)}`,
    workspaceId,
    JSON.stringify([
      draft.merchant,
      draft.expenseDate,
      draft.amountCents,
      expenseReceiptAmountScale(draft),
      draft.currency,
      draft.category,
      draft.claimantUserId,
    ])
  );
  const originalCurrency = draft.currency ?? (companyCapture ? activeWorkspace?.currency : "");
  const currency = fields.currency ?? originalCurrency ?? "";
  const currencyCode = CurrencyCodeSchema.safeParse(currency);
  const amount =
    fields.amount ??
    (draft.amountCents == null
      ? ""
      : formatMinorUnitDecimal(draft.amountCents, expenseReceiptAmountScale(draft)));
  const preserveStoredAmount =
    fields.amount === undefined && fields.currency === undefined && draft.amountCents !== null;
  const amountScale = preserveStoredAmount
    ? draft.amountScale
    : currencyCode.success
      ? currencyMinorUnitDigits(currencyCode.data)
      : undefined;
  const amountCents = preserveStoredAmount
    ? (draft.amountCents ?? undefined)
    : amountScale !== undefined
      ? parseMinorUnitDecimal(amount, amountScale)
      : undefined;
  const validAmount = amountCents !== undefined && amountCents > 0 && amountCents <= 2_147_483_647;
  const invalidCurrency = Boolean(currency.trim()) && !currencyCode.success;
  const canSubmit =
    Boolean(fields.merchant.trim() && fields.expenseDate && fields.category) &&
    currencyCode.success &&
    validAmount &&
    (!companyReceipt ||
      Boolean(companyReceipt.paymentMethod && companyReceipt.businessPurpose.trim()));
  const [assignee, setAssignee] = useState("");
  const [amountError, setAmountError] = useState(false);
  const needsAssignment = !draft.claimantUserId;
  const held = spendSafety.query.data?.status === "HELD";
  const reasons = spendSafety.query.data?.reasons;
  const reviewableHold = held && reasons?.length === 1 && reasons[0] === "POSSIBLE_DUPLICATE";
  const members = useQuery({
    queryKey: ["expense-receipt-claimants", workspaceId],
    queryFn: () => workspacesApi.listMembers(workspaceId),
    enabled: canReview && needsAssignment,
  });
  const update = useMutation({
    mutationFn: ({ input, submit }: { input: ExpenseReceiptDraftFields; submit: boolean }) =>
      expenseReceiptEmailApi.update(draft.id, input, submit),
    onSuccess: onChange,
    onSettled: () => void spendSafety.query.refetch(),
  });
  const assign = useMutation({
    mutationFn: () => expenseReceiptEmailApi.assign(draft.id, assignee),
    onSuccess: onChange,
  });
  const requestReview = useMutation({
    mutationFn: () => expenseReceiptEmailApi.requestSafetyReview(draft.id),
    onSuccess: onChange,
    onSettled: () => void spendSafety.query.refetch(),
  });
  const original = useMutation({ mutationFn: () => expenseReceiptEmailApi.original(draft.id) });

  const openOriginal = () => {
    const tab = window.open("about:blank", "_blank");
    if (tab) {
      tab.opener = null;
    }
    original.mutate(undefined, {
      onSuccess: ({ url }) => (tab ? tab.location.replace(url) : window.location.assign(url)),
      onError: () => tab?.close(),
    });
  };
  const save = (submit: boolean) => {
    if (invalidCurrency || (submit && (held || !canSubmit))) {
      return;
    }
    if (amount.trim() && !validAmount) {
      setAmountError(true);
      return;
    }
    setAmountError(false);
    update.mutate({
      submit,
      input: {
        merchant: blank(fields.merchant),
        expenseDate: blank(fields.expenseDate),
        amountCents: amountCents ?? null,
        ...(amountScale !== undefined ? { amountScale } : {}),
        companyReceipt,
        currency: currencyCode.success ? currencyCode.data : null,
        category: blank(fields.category),
      },
    });
  };
  const edit = (field: keyof typeof fields, value: string) => {
    setFields((current) => ({ ...current, [field]: value }));
    if (field === "category") {
      setCompanyReceipt((current) => current && { ...current, mealDetails: undefined });
    }
  };
  const error =
    update.error ?? assign.error ?? requestReview.error ?? original.error ?? members.error;

  return (
    <Card>
      <CardHeader className="gap-3">
        <CardTitle className="break-all">{draft.filename}</CardTitle>
        <div className="flex flex-wrap items-center gap-3">
          <Badge>
            {t(
              draft.submittedExpenseId
                ? "expenses.receiptEmail.submitted"
                : "expenses.receiptEmail.draft"
            )}
          </Badge>
          <Button
            type="button"
            variant="outline"
            disabled={original.isPending}
            onClick={openOriginal}
          >
            <ExternalLink className="h-4 w-4" />
            {t("expenses.receiptEmail.original")}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <SpendSafetyPanel {...spendSafety} />
        {reviewableHold &&
          !needsAssignment &&
          !draft.submittedExpenseId &&
          (draft.spendReviewRequested ? (
            <p role="status">{t("spendSafety.reviewRequested")}</p>
          ) : (
            <Button
              type="button"
              variant="outline"
              disabled={requestReview.isPending || update.isPending}
              onClick={() => requestReview.mutate()}
            >
              {t("spendSafety.requestReview")}
            </Button>
          ))}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {normalizeError(error).detail}
          </p>
        )}
        {draft.submittedExpenseId ? (
          <>
            {draft.companyReceipt && (
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="font-medium">{t("expenses.capture.payer")}</dt>
                  <dd>{t(`expenses.capture.${draft.companyReceipt.paymentMethod}`)}</dd>
                </div>
                <div className="break-words">
                  <dt className="font-medium">{t("expenses.capture.purpose")}</dt>
                  <dd>{draft.companyReceipt.businessPurpose}</dd>
                </div>
                {draft.companyReceipt.mealDetails?.participants && (
                  <div className="break-words">
                    <dt className="font-medium">{t("expenses.capture.participants")}</dt>
                    <dd>{draft.companyReceipt.mealDetails.participants}</dd>
                  </div>
                )}
                {draft.companyReceipt.mealDetails?.customerPartyId && (
                  <div>
                    <dt className="font-medium">{t("expenses.capture.customerSelected")}</dt>
                  </div>
                )}
              </dl>
            )}
            <Button asChild variant="outline">
              <Link to={`/expenses/${draft.submittedExpenseId}`}>
                {t("expenses.receiptEmail.viewExpense")}
              </Link>
            </Button>
          </>
        ) : needsAssignment ? (
          <div className="space-y-3">
            <Label htmlFor="receipt-assignee">{t("expenses.receiptEmail.assignTo")}</Label>
            <select
              id="receipt-assignee"
              value={assignee}
              onChange={(event) => setAssignee(event.target.value)}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            >
              <option value="">{t("expenses.receiptEmail.chooseMember")}</option>
              {members.data?.members
                .filter((member) => member.status === "ACTIVE")
                .map((member) => (
                  <option key={member.userId} value={member.userId}>
                    {member.name || member.email || member.userId}
                  </option>
                ))}
            </select>
            <Button disabled={!assignee || assign.isPending} onClick={() => assign.mutate()}>
              {t("expenses.receiptEmail.assign")}
            </Button>
          </div>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              save(true);
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="receipt-merchant">{t("expenses.merchant")}</Label>
                <Input
                  id="receipt-merchant"
                  value={fields.merchant}
                  onChange={(event) => edit("merchant", event.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="receipt-date">{t("expenses.date")}</Label>
                <Input
                  id="receipt-date"
                  type="date"
                  value={fields.expenseDate}
                  onChange={(event) => edit("expenseDate", event.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="receipt-amount">{t("expenses.amount")}</Label>
                <Input
                  id="receipt-amount"
                  inputMode="decimal"
                  value={amount}
                  onChange={(event) => edit("amount", event.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="receipt-currency">{t("expenses.receiptEmail.currency")}</Label>
                <Input
                  id="receipt-currency"
                  maxLength={3}
                  value={currency}
                  aria-invalid={invalidCurrency}
                  onChange={(event) => edit("currency", event.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="receipt-category">{t("expenses.category")}</Label>
                <select
                  id="receipt-category"
                  value={fields.category}
                  onChange={(event) => edit("category", event.target.value)}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="">{t("expenses.receiptEmail.chooseCategory")}</option>
                  {(companyCapture ? captureCategories : DE_EXPENSE_CATEGORIES).map((option) => (
                    <option key={option.value} value={option.value}>
                      {t(option.labelKey)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {companyReceipt && (
              <div className="space-y-4">
                <div className="space-y-1">
                  <Label htmlFor="company-receipt-payer">{t("expenses.capture.payer")}</Label>
                  <select
                    id="company-receipt-payer"
                    value={companyReceipt.paymentMethod ?? ""}
                    onChange={(event) => {
                      const result = CompanyReceiptPaymentMethodSchema.safeParse(
                        event.target.value
                      );
                      setCompanyReceipt({
                        ...companyReceipt,
                        paymentMethod: result.success ? result.data : null,
                      });
                    }}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  >
                    <option value="">{t("expenses.capture.choosePayer")}</option>
                    {CompanyReceiptPaymentMethodSchema.options.map((method) => (
                      <option key={method} value={method}>
                        {t(`expenses.capture.${method}`)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="company-receipt-purpose">{t("expenses.capture.purpose")}</Label>
                  <Textarea
                    id="company-receipt-purpose"
                    value={companyReceipt.businessPurpose}
                    maxLength={500}
                    onChange={(event) =>
                      setCompanyReceipt({ ...companyReceipt, businessPurpose: event.target.value })
                    }
                  />
                </div>
                {isExpenseMealCategory(fields.category) && (
                  <div className="space-y-1">
                    <Label htmlFor="company-receipt-participants">
                      {t("expenses.capture.participants")}
                    </Label>
                    <Textarea
                      id="company-receipt-participants"
                      value={companyReceipt.mealDetails?.participants ?? ""}
                      maxLength={500}
                      required={settings.data?.requireMealParticipants}
                      onChange={(event) =>
                        setCompanyReceipt({
                          ...companyReceipt,
                          mealDetails: {
                            ...companyReceipt.mealDetails,
                            participants: event.target.value.trim()
                              ? event.target.value
                              : undefined,
                          },
                        })
                      }
                    />
                  </div>
                )}
                {fields.category === "MEALS_CLIENT_ENTERTAINMENT" && (
                  <MealCustomerReference
                    value={companyReceipt.mealDetails?.customerPartyId}
                    onChange={(customerPartyId) =>
                      setCompanyReceipt({
                        ...companyReceipt,
                        mealDetails: { ...companyReceipt.mealDetails, customerPartyId },
                      })
                    }
                  />
                )}
              </div>
            )}
            {amountError && <p role="alert">{t("expenses.receiptEmail.invalidAmount")}</p>}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={update.isPending || requestReview.isPending || invalidCurrency}
                onClick={() => save(false)}
              >
                {t("expenses.receiptEmail.saveDraft")}
              </Button>
              <Button type="submit" disabled={held || update.isPending || !canSubmit}>
                {t("expenses.receiptEmail.submit")}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
