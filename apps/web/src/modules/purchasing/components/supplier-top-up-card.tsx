import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  Badge,
  Button,
  Card,
  CardContent,
  Input,
  Label,
  LoadingSkeleton,
  Textarea,
} from "@corely/ui";
import type {
  SupplierCreditCommand,
  VendorBillDto,
  VendorBillPurpose,
  VendorBillTopUpView,
} from "@corely/contracts";
import { useWorkspaceConfig } from "@corely/web-shared/shared/workspaces/workspace-config-provider";
import { purchasingApi } from "@/lib/purchasing-api";

type Props = {
  bill: VendorBillDto;
  workspaceId: string;
  canWrite: boolean;
  dirty: boolean;
  onChange: () => void;
};

export function SupplierTopUpCard(props: Props) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const key = ["supplier-top-up", props.workspaceId, props.bill.id, props.bill.updatedAt];
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      purchasingApi.getSupplierTopUp(props.workspaceId, props.bill.id, signal),
  });

  if (query.isPending) {
    return <LoadingSkeleton variant="detail" label={t("common.loading")} />;
  }
  if (query.isError) {
    return (
      <Card>
        <CardContent className="space-y-2 p-6">
          <h2 className="text-lg font-semibold">{t("purchasing.topUps.title")}</h2>
          <p role="alert" className="text-sm text-destructive">
            {t("common.error")}
          </p>
          <Button type="button" variant="outline" onClick={() => void query.refetch()}>
            {t("purchasing.topUps.retry")}
          </Button>
        </CardContent>
      </Card>
    );
  }
  return (
    <TopUpDetails
      {...props}
      key={`${props.workspaceId}:${props.bill.id}:${query.data.version}:${query.data.supplierDefaultVersion}`}
      record={query.data}
      onUpdated={(updated) => {
        client.setQueryData(key, updated);
        props.onChange();
      }}
      onDefaultChange={() => void client.invalidateQueries({ queryKey: key })}
    />
  );
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

function TopUpDetails({
  bill,
  workspaceId,
  canWrite,
  dirty,
  record,
  onUpdated,
  onDefaultChange,
}: Props & {
  record: VendorBillTopUpView;
  onUpdated: (record: VendorBillTopUpView) => void;
  onDefaultChange: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { config } = useWorkspaceConfig();
  const label = (name: string) => t(`purchasing.topUps.${name}`);
  const [purpose, setPurpose] = useState(record.purpose ?? record.suggestedPurpose);
  const [supplierDefault, setSupplierDefault] = useState(record.suggestedPurpose);
  const [reference, setReference] = useState(record.sourceReference ?? bill.billNumber ?? "");
  const [proof, setProof] = useState(record.supportingEvidence ?? "");
  const [showCredit, setShowCredit] = useState(false);
  const [creditReference, setCreditReference] = useState("");
  const [creditDate, setCreditDate] = useState("");
  const [creditAmount, setCreditAmount] = useState("");
  const [creditScale, setCreditScale] = useState(record.amountScale);
  const [creditCurrency, setCreditCurrency] = useState(record.currency ?? "");
  const [creditProof, setCreditProof] = useState("");
  const [reverseId, setReverseId] = useState("");
  const [reverseReason, setReverseReason] = useState("");
  const lastCommand = useRef<{ payload: string; commandId: string } | undefined>(undefined);
  const isDraft = bill.status === "DRAFT";
  const canEditPurpose = canWrite && !dirty && isDraft;
  const supplierId = bill.supplierPartyId;
  const canSetDefault = Boolean(
    canWrite && config?.currentUser.isWorkspaceAdmin && bill.supplierPartyId
  );
  const canRecord = canWrite && !isDraft && bill.status !== "VOID";
  const commandId = (input: unknown) => {
    const payload = JSON.stringify(input);
    if (lastCommand.current?.payload !== payload) {
      lastCommand.current = { payload, commandId: crypto.randomUUID() };
    }
    return lastCommand.current.commandId;
  };

  const confirm = useMutation({
    mutationFn: () => {
      const expectedVersion = record.version;
      const fields =
        purpose === "BALANCE_TOP_UP"
          ? { purpose, sourceReference: reference, supportingEvidence: proof, expectedVersion }
          : { purpose, reason: proof, expectedVersion };
      return purchasingApi.confirmSupplierTopUpPurpose(workspaceId, bill.id, {
        ...fields,
        commandId: commandId(fields),
      });
    },
    onSuccess: onUpdated,
  });
  const supplier = useMutation({
    mutationFn: (supplierId: string) => {
      const fields = { purpose: supplierDefault, expectedVersion: record.supplierDefaultVersion };
      return purchasingApi.setSupplierBillPurposeDefault(workspaceId, supplierId, {
        ...fields,
        commandId: commandId(fields),
      });
    },
    onSuccess: onDefaultChange,
  });
  const credit = useMutation({
    mutationFn: (command: SupplierCreditCommand) =>
      purchasingApi.recordSupplierCredit(workspaceId, bill.id, command),
    onSuccess: onUpdated,
  });

  function recordCredit(event: FormEvent) {
    event.preventDefault();
    const fields = {
      action: "RECORD" as const,
      amountMinor: Number(creditAmount),
      amountScale: creditScale,
      currency: creditCurrency,
      creditDate,
      externalReference: creditReference,
      supportingEvidence: creditProof,
      expectedVersion: record.version,
    };
    credit.mutate({ ...fields, commandId: commandId(fields) });
  }

  function reverseCredit(event: FormEvent) {
    event.preventDefault();
    const fields = {
      action: "REVERSE" as const,
      creditId: reverseId,
      reason: reverseReason,
      expectedVersion: record.version,
    };
    credit.mutate({ ...fields, commandId: commandId(fields) });
  }

  const money = (amount: number, currency = record.currency, scale = record.amountScale) =>
    currency
      ? new Intl.NumberFormat(i18n.resolvedLanguage, {
          style: "currency",
          currency,
          minimumFractionDigits: scale,
          maximumFractionDigits: scale,
        }).format(amount / 10 ** scale)
      : "—";

  const error = confirm.error ?? supplier.error ?? credit.error;
  const selectPurpose = (
    id: string,
    value: VendorBillPurpose,
    onChange: (value: VendorBillPurpose) => void
  ) => (
    <select
      id={id}
      className="h-10 w-full rounded-md border bg-background px-3"
      value={value}
      onChange={(event) =>
        onChange(event.target.value === "BALANCE_TOP_UP" ? "BALANCE_TOP_UP" : "INVOICE")
      }
    >
      <option value="INVOICE">{label("INVOICE")}</option>
      <option value="BALANCE_TOP_UP">{label("BALANCE_TOP_UP")}</option>
    </select>
  );

  return (
    <Card>
      <CardContent className="space-y-4 p-6">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">{label("title")}</h2>
          <Badge variant="outline">{label(record.purpose ?? record.suggestedPurpose)}</Badge>
          {canWrite && record.purpose === "BALANCE_TOP_UP" && (
            <Button asChild size="sm" variant="outline">
              <Link to={`/finance/statement-import?bill=${encodeURIComponent(bill.id)}`}>
                {label("importCredit")}
              </Link>
            </Button>
          )}
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error.message}
          </p>
        )}
        {isDraft && record.suggestedPurpose === "BALANCE_TOP_UP" && !record.confirmationCurrent && (
          <p role="status" className="text-sm text-muted-foreground">
            {label("confirmHint")}
          </p>
        )}
        {canEditPurpose && (
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              confirm.mutate();
            }}
          >
            <Field id="bill-purpose" label={label("purpose")}>
              {selectPurpose("bill-purpose", purpose, setPurpose)}
            </Field>
            {purpose === "BALANCE_TOP_UP" && (
              <Field id="top-up-reference" label={label("sourceReference")}>
                <Input
                  id="top-up-reference"
                  required
                  maxLength={140}
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                />
              </Field>
            )}
            <Field
              id="purpose-evidence"
              label={label(purpose === "BALANCE_TOP_UP" ? "evidence" : "reason")}
            >
              <Textarea
                id="purpose-evidence"
                required
                maxLength={500}
                value={proof}
                onChange={(event) => setProof(event.target.value)}
              />
            </Field>
            <Button type="submit" variant="outline" size="sm" disabled={confirm.isPending}>
              {label("confirm")}
            </Button>
          </form>
        )}
        {record.purpose === "BALANCE_TOP_UP" && (
          <>
            {record.sourceReference && (
              <p className="break-words text-sm">
                {label("sourceReference")} · {record.sourceReference}
              </p>
            )}
            {record.supportingEvidence && !canEditPurpose && (
              <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">
                {record.supportingEvidence}
              </p>
            )}
            <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              <div>
                <dt className="text-muted-foreground">{label("payment")}</dt>
                <dd className="font-medium">
                  {money(record.paidMinor)} / {money(record.totalMinor)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{label("supplierCredit")}</dt>
                <dd className="flex flex-wrap items-center gap-2">
                  <span>{money(record.matchingCreditMinor)}</span>
                  <Badge variant="outline">{label(record.creditStatus)}</Badge>
                </dd>
              </div>
            </dl>
            {record.followUpCredit && (
              <p role="status" className="text-sm font-medium">
                {label("followUp")}
              </p>
            )}
            {record.credits.length > 0 && (
              <ul className="divide-y border-y">
                {record.credits.map((entry) => (
                  <li className="space-y-1 py-3 text-sm" key={entry.id}>
                    <div className="flex flex-wrap justify-between gap-2">
                      <span className="break-all font-medium">{entry.externalReference}</span>
                      <span>{money(entry.amountMinor, entry.currency, entry.amountScale)}</span>
                    </div>
                    <p className="text-muted-foreground">{entry.creditDate}</p>
                    <p className="whitespace-pre-wrap break-words">{entry.supportingEvidence}</p>
                    {entry.reversal ? (
                      <p className="break-words text-muted-foreground">
                        {label("REVERSED")} · {entry.reversal.reason}
                      </p>
                    ) : (
                      canWrite &&
                      (reverseId === entry.id ? (
                        <form className="space-y-2" onSubmit={reverseCredit}>
                          <Field id="credit-reversal" label={label("reason")}>
                            <Textarea
                              id="credit-reversal"
                              required
                              maxLength={500}
                              value={reverseReason}
                              onChange={(event) => setReverseReason(event.target.value)}
                            />
                          </Field>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="submit"
                              variant="outline"
                              size="sm"
                              disabled={credit.isPending}
                            >
                              {label("confirmReverse")}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setReverseId("")}
                            >
                              {t("common.cancel")}
                            </Button>
                          </div>
                        </form>
                      ) : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setReverseId(entry.id);
                            setReverseReason("");
                          }}
                        >
                          {label("reverse")}
                        </Button>
                      ))
                    )}
                  </li>
                ))}
              </ul>
            )}
            {canRecord &&
              (showCredit ? (
                <form className="grid gap-3" onSubmit={recordCredit}>
                  <Field id="credit-reference" label={label("creditReference")}>
                    <Input
                      id="credit-reference"
                      required
                      maxLength={140}
                      value={creditReference}
                      onChange={(event) => setCreditReference(event.target.value)}
                    />
                  </Field>
                  <Field id="credit-date" label={label("creditDate")}>
                    <Input
                      id="credit-date"
                      type="date"
                      required
                      value={creditDate}
                      onChange={(event) => setCreditDate(event.target.value)}
                    />
                  </Field>
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                    <Field id="credit-amount" label={label("creditAmount")}>
                      <Input
                        id="credit-amount"
                        type="number"
                        min={1}
                        step={1}
                        required
                        value={creditAmount}
                        onChange={(event) => setCreditAmount(event.target.value)}
                      />
                    </Field>
                    <Field id="credit-currency" label={label("creditCurrency")}>
                      <Input
                        id="credit-currency"
                        pattern="[A-Z]{3}"
                        required
                        value={creditCurrency}
                        onChange={(event) => setCreditCurrency(event.target.value.toUpperCase())}
                      />
                    </Field>
                  </div>
                  <Field id="credit-scale" label={label("creditScale")}>
                    <Input
                      id="credit-scale"
                      type="number"
                      min={0}
                      max={3}
                      step={1}
                      required
                      value={creditScale}
                      onChange={(event) => setCreditScale(Number(event.target.value))}
                    />
                  </Field>
                  <Field id="credit-evidence" label={label("evidence")}>
                    <Textarea
                      id="credit-evidence"
                      required
                      maxLength={500}
                      value={creditProof}
                      onChange={(event) => setCreditProof(event.target.value)}
                    />
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" size="sm" disabled={credit.isPending}>
                      {label("recordCredit")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setShowCredit(false)}
                    >
                      {t("common.cancel")}
                    </Button>
                  </div>
                </form>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowCredit(true)}
                >
                  {label("recordCredit")}
                </Button>
              ))}
          </>
        )}
        {canSetDefault && supplierId && (
          <form
            className="space-y-2 border-t pt-4"
            onSubmit={(event) => {
              event.preventDefault();
              supplier.mutate(supplierId);
            }}
          >
            <Field id="supplier-purpose" label={label("supplierDefault")}>
              {selectPurpose("supplier-purpose", supplierDefault, setSupplierDefault)}
            </Field>
            <Button
              variant="outline"
              type="submit"
              size="sm"
              disabled={supplier.isPending || supplierDefault === record.suggestedPurpose}
            >
              {label("saveDefault")}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
