import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Card, CardContent } from "@corely/ui";
import { Button } from "@corely/ui";
import { Input } from "@corely/ui";
import { Label } from "@corely/ui";
import { Textarea } from "@corely/ui";
import { purchasingApi } from "@/lib/purchasing-api";

type LineItem = {
  description: string;
  quantity: number;
  unitCostCents: string;
};

export default function NewPurchaseOrderPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: suppliersData } = useQuery({
    queryKey: ["suppliers"],
    queryFn: () => purchasingApi.listSuppliers(),
  });

  const suppliers = suppliersData?.suppliers ?? [];
  const [supplierPartyId, setSupplierPartyId] = useState("");
  const [currency, setCurrency] = useState("EUR");
  const [orderDate, setOrderDate] = useState(new Date().toISOString().slice(0, 10));
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState("");
  const [notes, setNotes] = useState("");
  const [lineItems, setLineItems] = useState<LineItem[]>([
    { description: "", quantity: 1, unitCostCents: "" },
  ]);

  useEffect(() => {
    if (!supplierPartyId && suppliers.length) {
      setSupplierPartyId(suppliers[0].id);
    }
  }, [supplierPartyId, suppliers]);

  const createMutation = useMutation({
    mutationFn: () =>
      purchasingApi.createPurchaseOrder({
        supplierPartyId,
        currency,
        orderDate,
        expectedDeliveryDate: expectedDeliveryDate || undefined,
        notes: notes || undefined,
        lineItems: lineItems.map((item) => ({
          description: item.description,
          quantity: Number(item.quantity),
          unitCostCents: Number(item.unitCostCents),
          ...(item.unitCostCents === "" ? { unitPriceUnset: true } : {}),
        })),
      }),
    onSuccess: (po) => {
      void queryClient.invalidateQueries({ queryKey: ["purchaseOrders"] });
      navigate(`/purchasing/purchase-orders/${po.id}`);
    },
  });

  const updateLineItem = <TKey extends keyof LineItem>(
    index: number,
    field: TKey,
    value: LineItem[TKey]
  ) => {
    const next = [...lineItems];
    next[index] = { ...next[index], [field]: value };
    setLineItems(next);
  };

  const addLineItem = () => {
    setLineItems([...lineItems, { description: "", quantity: 1, unitCostCents: "" }]);
  };

  const removeLineItem = (index: number) => {
    if (lineItems.length === 1) {
      return;
    }
    setLineItems(lineItems.filter((_, i) => i !== index));
  };

  return (
    <div className="p-6 lg:p-8 space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => navigate("/purchasing/purchase-orders")}
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <h1 className="text-h1 text-foreground">{t("purchasing.purchaseOrders.new")}</h1>
        </div>
        <Button variant="outline" onClick={() => navigate("/purchasing/purchase-orders")}>
          {t("common.cancel")}
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2">
          <CardContent className="p-6 space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>{t("purchasing.fields.supplier")}</Label>
                <select
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={supplierPartyId}
                  onChange={(event) => setSupplierPartyId(event.target.value)}
                >
                  {suppliers.map((supplier) => (
                    <option key={supplier.id} value={supplier.id}>
                      {supplier.displayName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label>{t("purchasing.fields.currency")}</Label>
                <Input value={currency} onChange={(event) => setCurrency(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>{t("purchasing.fields.orderDate")}</Label>
                <Input
                  type="date"
                  value={orderDate}
                  onChange={(event) => setOrderDate(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>{t("purchasing.fields.expectedDelivery")}</Label>
                <Input
                  type="date"
                  value={expectedDeliveryDate}
                  onChange={(event) => setExpectedDeliveryDate(event.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label>{t("common.notes")}</Label>
              <Textarea value={notes} onChange={(event) => setNotes(event.target.value)} />
            </div>

            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Label>{t("purchasing.fields.lineItems")}</Label>
                <Button variant="outline" size="sm" onClick={addLineItem}>
                  <Plus className="h-4 w-4" />
                  {t("purchasing.invoiceEmail.addLine")}
                </Button>
              </div>
              {lineItems.map((item, index) => (
                <div key={index} className="grid grid-cols-1 gap-3 items-end sm:grid-cols-12">
                  <div className="sm:col-span-5">
                    <Label>{t("common.description")}</Label>
                    <Input
                      value={item.description}
                      onChange={(event) => updateLineItem(index, "description", event.target.value)}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <Label>{t("purchasing.invoiceEmail.lineQuantity")}</Label>
                    <Input
                      type="number"
                      min="1"
                      value={item.quantity}
                      onChange={(event) =>
                        updateLineItem(index, "quantity", Number(event.target.value))
                      }
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <Label htmlFor={`purchase-order-unit-cost-${index}`}>
                      {t("purchasing.invoiceEmail.lineUnitCents")} · {t("common.optional")}
                    </Label>
                    <Input
                      id={`purchase-order-unit-cost-${index}`}
                      type="number"
                      min="0"
                      value={item.unitCostCents}
                      onChange={(event) =>
                        updateLineItem(index, "unitCostCents", event.target.value)
                      }
                    />
                  </div>
                  <div className="flex justify-end sm:col-span-1">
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
              <h2 className="text-lg font-semibold">
                {t("purchasing.purchaseOrders.review.title")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {t("purchasing.purchaseOrders.review.description")}
              </p>
              <Button
                variant="accent"
                className="w-full"
                onClick={() => createMutation.mutate()}
                disabled={!supplierPartyId || createMutation.isPending}
              >
                {createMutation.isPending
                  ? t("purchasing.purchaseOrders.review.creating")
                  : t("purchasing.purchaseOrders.review.createDraft")}
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
