import { normalizeError } from "@corely/api-client";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import { PageLoadingSkeleton } from "@corely/web-shared/shared/components/page-loading-skeleton";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import { Card, CardContent } from "@corely/ui";
import { Button } from "@corely/ui";
import { Input } from "@corely/ui";
import { Label } from "@corely/ui";
import { Textarea } from "@corely/ui";
import { purchasingApi } from "@/lib/purchasing-api";
import { useWorkspace } from "@/shared/workspaces/workspace-provider";
import { parseVendorBillLineAmounts, validVendorBillLineAmounts } from "../vendor-bill-money";

const emptyLine = { description: "", quantity: "1", unitCost: "0" };

export default function NewVendorBillPage() {
  const uiCopy = useUiCopy("ui.purchasing-newvendorbillpage");
  const { t } = useTranslation();
  const { activeWorkspace, activeWorkspaceId, isInitialLoading } = useWorkspace();
  const permissions = useEffectivePermissions();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: suppliersData } = useQuery({
    queryKey: ["suppliers", activeWorkspaceId],
    queryFn: () => purchasingApi.listSuppliers(),
    enabled: Boolean(activeWorkspaceId),
  });
  const moneyBasis = useQuery({
    queryKey: ["vendor-bill-money-basis", activeWorkspaceId],
    queryFn: () => purchasingApi.getVendorBillMoneyBasis(),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    enabled: Boolean(activeWorkspaceId),
  });

  const suppliers = suppliersData?.suppliers ?? [];
  const [selectedSupplierId, setSelectedSupplierId] = useState("");
  const supplierPartyId = suppliers.some((supplier) => supplier.id === selectedSupplierId)
    ? selectedSupplierId
    : selectedSupplierId
      ? ""
      : (suppliers[0]?.id ?? "");
  const [billNumber, setBillNumber] = useState("");
  const [billDate, setBillDate] = useState(new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState(new Date().toISOString().slice(0, 10));
  const [currencyInput, setCurrencyInput] = useState<string>();
  const currency = currencyInput ?? activeWorkspace?.currency ?? "EUR";
  const currencyCode = currency.trim().toUpperCase();
  const wholeDong = currencyCode === "VND" && moneyBasis.data?.wholeDongForVnd === true;
  const waitingForBasis =
    currencyCode === "VND" && (!moneyBasis.data || moneyBasis.isFetching || moneyBasis.isError);
  const [notes, setNotes] = useState("");
  const [lineItems, setLineItems] = useState([emptyLine]);
  const parsedLines = lineItems.map((item) => ({
    description: item.description,
    ...parseVendorBillLineAmounts(item, wholeDong),
  }));
  const validLines = validVendorBillLineAmounts(parsedLines, wholeDong);

  const createMutation = useMutation({
    mutationFn: () =>
      purchasingApi.createVendorBill({
        supplierPartyId,
        billNumber: billNumber || undefined,
        billDate,
        dueDate,
        currency: currencyCode,
        expectedAmountScale: wholeDong ? 0 : null,
        notes: notes || undefined,
        lineItems: parsedLines,
      }),
    onSuccess: (bill) => {
      void queryClient.invalidateQueries({ queryKey: ["vendorBills"] });
      navigate(`/purchasing/vendor-bills/${bill.id}`);
    },
  });

  const updateLineItem = (index: number, field: keyof typeof emptyLine, value: string) => {
    setLineItems((current) =>
      current.map((item, position) => (position === index ? { ...item, [field]: value } : item))
    );
  };

  const addLineItem = () => {
    setLineItems([...lineItems, emptyLine]);
  };

  const removeLineItem = (index: number) => {
    if (lineItems.length === 1) {
      return;
    }
    setLineItems(lineItems.filter((_, i) => i !== index));
  };

  if (isInitialLoading || permissions.isLoading) {
    return <PageLoadingSkeleton variant="form" />;
  }
  if (!hasPermission(permissions.data?.permissions, "purchasing.write")) {
    return (
      <p role="alert" className="p-6 text-destructive">
        {t("purchasing.vendorBills.creationDenied")}
      </p>
    );
  }

  return (
    <div className="p-6 lg:p-8 space-y-6 animate-fade-in">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" onClick={() => navigate("/purchasing/vendor-bills")}>
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <h1 className="text-h1 text-foreground">{uiCopy("new-vendor-bill")}</h1>
        </div>
        <Button variant="outline" onClick={() => navigate("/purchasing/vendor-bills")}>
          {uiCopy("cancel")}
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2">
          <CardContent className="p-6 space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="new-vendor-bill-supplier">{uiCopy("supplier")}</Label>
                <select
                  id="new-vendor-bill-supplier"
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={supplierPartyId}
                  onChange={(event) => setSelectedSupplierId(event.target.value)}
                >
                  <option value="" disabled>
                    {t("purchasing.invoiceEmail.chooseSupplier")}
                  </option>
                  {suppliers.map((supplier) => (
                    <option key={supplier.id} value={supplier.id}>
                      {supplier.displayName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label>{uiCopy("bill-number")}</Label>
                <Input value={billNumber} onChange={(event) => setBillNumber(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>{uiCopy("bill-date")}</Label>
                <Input
                  type="date"
                  value={billDate}
                  onChange={(event) => setBillDate(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>{uiCopy("due-date")}</Label>
                <Input
                  type="date"
                  value={dueDate}
                  onChange={(event) => setDueDate(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="new-vendor-bill-currency">{uiCopy("currency")}</Label>
                <Input
                  id="new-vendor-bill-currency"
                  value={currency}
                  onChange={(event) => setCurrencyInput(event.target.value)}
                  maxLength={3}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label>{uiCopy("notes")}</Label>
              <Textarea value={notes} onChange={(event) => setNotes(event.target.value)} />
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <Label>{uiCopy("line-items")}</Label>
                <Button variant="outline" size="sm" onClick={addLineItem}>
                  <Plus className="h-4 w-4" />
                  {uiCopy("add-line")}
                </Button>
              </div>
              {lineItems.map((item, index) => (
                <div
                  key={index}
                  className="grid grid-cols-[1fr_1fr_auto] items-end gap-3 sm:grid-cols-[2fr_1fr_1fr_auto]"
                >
                  <div className="col-span-full sm:col-span-1">
                    <Label htmlFor={`new-vendor-bill-description-${index}`}>
                      {uiCopy("description")}
                    </Label>
                    <Input
                      id={`new-vendor-bill-description-${index}`}
                      value={item.description}
                      onChange={(event) => updateLineItem(index, "description", event.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor={`new-vendor-bill-quantity-${index}`}>{uiCopy("qty")}</Label>
                    <Input
                      id={`new-vendor-bill-quantity-${index}`}
                      type="number"
                      min="1"
                      step={wholeDong ? 1 : "any"}
                      disabled={waitingForBasis}
                      value={item.quantity}
                      onChange={(event) => updateLineItem(index, "quantity", event.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor={`new-vendor-bill-price-${index}`}>
                      {wholeDong
                        ? t("purchasing.vendorBills.unitCostVnd")
                        : uiCopy("unit-cost-cents")}
                    </Label>
                    <Input
                      id={`new-vendor-bill-price-${index}`}
                      inputMode="numeric"
                      disabled={waitingForBasis}
                      value={item.unitCost}
                      aria-invalid={Number.isNaN(parsedLines[index].unitCostCents)}
                      onChange={(event) => updateLineItem(index, "unitCost", event.target.value)}
                    />
                  </div>
                  <div className="flex justify-end">
                    <Button variant="ghost" size="icon" onClick={() => removeLineItem(index)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-4">
          <Card>
            <CardContent className="p-6 space-y-4">
              <h2 className="text-lg font-semibold">{uiCopy("review")}</h2>
              <p className="text-sm text-muted-foreground">
                {uiCopy("confirm-bill-details-before")}
              </p>
              {!validLines && (
                <p className="text-sm text-destructive" role="alert">
                  {t(
                    wholeDong
                      ? "purchasing.vendorBills.invalidWholeDongLines"
                      : "purchasing.vendorBills.invalidLineAmounts"
                  )}
                </p>
              )}
              {waitingForBasis && (
                <p role="status" className="text-sm text-muted-foreground">
                  {t(
                    moneyBasis.isError
                      ? "purchasing.vendorBills.moneyBasisUnavailable"
                      : "purchasing.vendorBills.checkingMoneyBasis"
                  )}
                </p>
              )}
              {createMutation.isError && (
                <p className="text-sm text-destructive" role="alert">
                  {normalizeError(createMutation.error).detail}
                </p>
              )}
              <Button
                variant="accent"
                className="w-full"
                onClick={() => createMutation.mutate()}
                disabled={
                  !supplierPartyId ||
                  !/^[A-Z]{3}$/.test(currencyCode) ||
                  !validLines ||
                  waitingForBasis ||
                  !billDate ||
                  !dueDate ||
                  createMutation.isPending
                }
              >
                {createMutation.isPending ? uiCopy("creating") : uiCopy("create-bill-draft")}
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
