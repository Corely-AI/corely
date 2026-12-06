import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import React, { useState, type FC } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useNavigate } from "react-router-dom";
import { Calculator, CheckCircle2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@corely/ui";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@corely/ui";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@corely/ui";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@corely/ui";
import { RadioGroup, RadioGroupItem } from "@corely/ui";
import { Label } from "@corely/ui";
import { PageLoadingSkeleton } from "@corely/web-shared/shared/components/page-loading-skeleton";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { AccountingPrerequisiteError } from "../components/accounting-prerequisite-error";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import {
  GERMAN_ACCOUNTING_PROFILE_VERSION,
  VIETNAMESE_ACCOUNTING_FISCAL_YEAR,
  VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
} from "@corely/contracts";
import { useSetupAccounting } from "../queries";

const setupFormSchema = z.object({
  baseCurrency: z.string().min(3).max(3),
  fiscalYearStartMonthDay: z.string().regex(/^\d{2}-\d{2}$/),
  periodLockingEnabled: z.boolean(),
  entryNumberPrefix: z.string().min(1),
  template: z.enum(["minimal", "freelancer", "smallBusiness", "standard", "vnTt133", "deSkr03"]),
});

type SetupFormData = z.infer<typeof setupFormSchema>;

/**
 * Setup wizard for initializing accounting module
 */
export const SetupWizard: FC = () => {
  const uiCopy = useUiCopy("ui.accounting-setupwizard");
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { activeWorkspace } = useWorkspace();
  const permissions = useEffectivePermissions();
  const setupMutation = useSetupAccounting();
  const [confirmation, setConfirmation] = useState<{ entityId: string; year: number }>();
  // Derived on every render so the choices follow a year rollover while the app stays open.
  // Later fiscal years open automatically when the first entry is posted in them.
  const currentYear = new Date().getFullYear();
  const germanFiscalYears = [currentYear - 1, currentYear];
  const [pickedGermanFiscalYear, setGermanFiscalYear] = useState<number>();
  const germanFiscalYear =
    pickedGermanFiscalYear !== undefined && germanFiscalYears.includes(pickedGermanFiscalYear)
      ? pickedGermanFiscalYear
      : currentYear;

  const form = useForm<SetupFormData>({
    resolver: zodResolver(setupFormSchema),
    defaultValues: {
      baseCurrency: "EUR",
      fiscalYearStartMonthDay: "01-01",
      periodLockingEnabled: false,
      entryNumberPrefix: "JE-",
      template: "standard",
    },
  });

  const selectedTemplate = form.watch("template");
  const pilotSelected = selectedTemplate === "vnTt133";
  const germanSelected = selectedTemplate === "deSkr03";
  const profileSelected = pilotSelected || germanSelected;
  const canUsePilot = Boolean(
    activeWorkspace?.kind === "COMPANY" &&
    activeWorkspace.countryCode === "VN" &&
    activeWorkspace.currency === "VND" &&
    activeWorkspace.legalEntityId
  );
  const canUseGerman = Boolean(
    activeWorkspace?.kind === "COMPANY" &&
    activeWorkspace.countryCode === "DE" &&
    activeWorkspace.currency === "EUR" &&
    activeWorkspace.legalEntityId
  );
  const canUseSelectedProfile = pilotSelected ? canUsePilot : canUseGerman;
  const confirmationYear = germanSelected ? germanFiscalYear : VIETNAMESE_ACCOUNTING_FISCAL_YEAR;
  const profileConfirmed =
    confirmation?.entityId === activeWorkspace?.legalEntityId &&
    confirmation?.year === confirmationYear;

  const onSubmit = async (data: SetupFormData) => {
    if (data.template === "vnTt133") {
      if (!canUsePilot || !profileConfirmed || !activeWorkspace?.legalEntityId) {
        return;
      }
      await setupMutation.mutateAsync({
        baseCurrency: "VND",
        fiscalYearStartMonthDay: "01-01",
        periodLockingEnabled: true,
        entryNumberPrefix: "JE",
        template: "standard",
        vietnamesePilot: {
          legalEntityId: activeWorkspace.legalEntityId,
          fiscalYear: VIETNAMESE_ACCOUNTING_FISCAL_YEAR,
          profileVersion: VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
          accountantConfirmed: true,
        },
      });
      navigate("/accounting/opening-balances");
      return;
    }
    if (data.template === "deSkr03") {
      if (!canUseGerman || !profileConfirmed || !activeWorkspace?.legalEntityId) {
        return;
      }
      await setupMutation.mutateAsync({
        baseCurrency: "EUR",
        fiscalYearStartMonthDay: "01-01",
        periodLockingEnabled: true,
        entryNumberPrefix: "JE",
        template: "standard",
        germanProfile: {
          legalEntityId: activeWorkspace.legalEntityId,
          fiscalYear: germanFiscalYear,
          profileVersion: GERMAN_ACCOUNTING_PROFILE_VERSION,
          accountantConfirmed: true,
        },
      });
      navigate("/accounting/opening-balances");
      return;
    }
    await setupMutation.mutateAsync({ ...data, template: data.template });
    navigate("/accounting");
  };

  const templates = [
    {
      value: "minimal" as const,
      label: t("accounting.setup.templates.minimal.label"),
      description: t("accounting.setup.templates.minimal.description"),
    },
    {
      value: "freelancer" as const,
      label: t("accounting.setup.templates.freelancer.label"),
      description: t("accounting.setup.templates.freelancer.description"),
    },
    {
      value: "smallBusiness" as const,
      label: t("accounting.setup.templates.smallBusiness.label"),
      description: t("accounting.setup.templates.smallBusiness.description"),
    },
    {
      value: "standard" as const,
      label: t("accounting.setup.templates.standard.label"),
      description: t("accounting.setup.templates.standard.description"),
    },
    {
      value: "vnTt133" as const,
      label: t("accounting.pilot.title"),
      description: t("accounting.pilot.description", { year: VIETNAMESE_ACCOUNTING_FISCAL_YEAR }),
      disabled: !canUsePilot,
      unavailable: t("accounting.pilot.unavailable"),
    },
    {
      value: "deSkr03" as const,
      label: t("accounting.germanProfile.title"),
      description: t("accounting.germanProfile.description"),
      disabled: !canUseGerman,
      unavailable: t("accounting.germanProfile.unavailable"),
    },
  ];

  if (permissions.isLoading) {
    return <PageLoadingSkeleton />;
  }
  if (permissions.error) {
    return (
      <AccountingPrerequisiteError
        error={permissions.error}
        deniedMessage={t("accounting.pilot.setupDenied")}
        retry={() => void permissions.refetch()}
      />
    );
  }
  if (!hasPermission(permissions.data?.permissions, "accounting.setup.manage")) {
    return (
      <p role="alert" className="container py-8">
        {t("accounting.pilot.setupDenied")}
      </p>
    );
  }

  return (
    <div className="container max-w-3xl py-8">
      <div className="mb-8 text-center">
        <div className="flex justify-center mb-4">
          <div className="p-3 bg-primary/10 rounded-full">
            <Calculator className="h-8 w-8 text-primary" />
          </div>
        </div>
        <h1 className="text-3xl font-bold mb-2">{t("accounting.setup.title")}</h1>
        <p className="text-muted-foreground">{t("accounting.setup.subtitle")}</p>
      </div>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
          {/* Basic Settings */}
          <Card>
            <CardHeader>
              <CardTitle>{t("accounting.setup.basic.title")}</CardTitle>
              <CardDescription>{t("accounting.setup.basic.description")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {pilotSelected ? (
                <p>
                  {t("accounting.pilot.fixedSettings", { year: VIETNAMESE_ACCOUNTING_FISCAL_YEAR })}
                </p>
              ) : germanSelected ? (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="german-fiscal-year">
                      {t("accounting.germanProfile.fiscalYear")}
                    </Label>
                    <Select
                      value={String(germanFiscalYear)}
                      onValueChange={(value) => {
                        setGermanFiscalYear(Number(value));
                        setConfirmation(undefined);
                      }}
                    >
                      <SelectTrigger id="german-fiscal-year">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {germanFiscalYears.map((year) => (
                          <SelectItem key={year} value={String(year)}>
                            {year}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <p>{t("accounting.germanProfile.fixedSettings", { year: germanFiscalYear })}</p>
                </div>
              ) : (
                <>
                  <FormField
                    control={form.control}
                    name="baseCurrency"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("accounting.setup.baseCurrency")}</FormLabel>
                        <Select onValueChange={field.onChange} defaultValue={field.value}>
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder={t("accounting.setup.selectCurrency")} />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="EUR">
                              {uiCopy("eur") + " "}
                              {t("common.currencies.eur")}
                            </SelectItem>
                            <SelectItem value="USD">
                              {uiCopy("usd") + " "}
                              {t("common.currencies.usd")}
                            </SelectItem>
                            <SelectItem value="GBP">
                              {uiCopy("gbp") + " "}
                              {t("common.currencies.gbp")}
                            </SelectItem>
                            <SelectItem value="CHF">
                              {uiCopy("chf") + " "}
                              {t("common.currencies.chf")}
                            </SelectItem>
                            <SelectItem value="VND">VND (₫)</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormDescription>{t("accounting.setup.baseCurrencyHelp")}</FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="fiscalYearStartMonthDay"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("accounting.setup.fiscalYearStart")}</FormLabel>
                        <Select onValueChange={field.onChange} defaultValue={field.value}>
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder={t("accounting.setup.selectFiscalStart")} />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="01-01">
                              {t("accounting.setup.fiscalStart.jan1")}
                            </SelectItem>
                            <SelectItem value="04-01">
                              {t("accounting.setup.fiscalStart.apr1")}
                            </SelectItem>
                            <SelectItem value="07-01">
                              {t("accounting.setup.fiscalStart.jul1")}
                            </SelectItem>
                            <SelectItem value="10-01">
                              {t("accounting.setup.fiscalStart.oct1")}
                            </SelectItem>
                          </SelectContent>
                        </Select>
                        <FormDescription>{t("accounting.setup.fiscalYearHelp")}</FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="periodLockingEnabled"
                    render={({ field }) => (
                      <FormItem className="flex flex-row items-start space-x-3 space-y-0 rounded-md border p-4">
                        <FormControl>
                          <input
                            type="checkbox"
                            checked={field.value}
                            onChange={field.onChange}
                            className="h-4 w-4 mt-1"
                          />
                        </FormControl>
                        <div className="space-y-1 leading-none">
                          <FormLabel>{t("accounting.setup.periodLocking")}</FormLabel>
                          <FormDescription>
                            {t("accounting.setup.periodLockingHelp")}
                          </FormDescription>
                        </div>
                      </FormItem>
                    )}
                  />
                </>
              )}
            </CardContent>
          </Card>

          {/* Chart of Accounts Template */}
          <Card>
            <CardHeader>
              <CardTitle>{t("accounting.setup.chartOfAccountsTitle")}</CardTitle>
              <CardDescription>{t("accounting.setup.chartOfAccountsDescription")}</CardDescription>
            </CardHeader>
            <CardContent>
              <FormField
                control={form.control}
                name="template"
                render={({ field }) => (
                  <FormItem className="space-y-3">
                    <FormControl>
                      <RadioGroup
                        onValueChange={field.onChange}
                        defaultValue={field.value}
                        className="grid gap-4"
                      >
                        {templates.map((template) => (
                          <div key={template.value}>
                            <RadioGroupItem
                              value={template.value}
                              id={template.value}
                              className="peer sr-only"
                              disabled={template.disabled}
                            />
                            <Label
                              htmlFor={template.value}
                              className="flex flex-col items-start justify-between rounded-md border-2 border-muted bg-popover p-4 hover:bg-accent hover:text-accent-foreground peer-data-[state=checked]:border-primary [&:has([data-state=checked])]:border-primary cursor-pointer peer-disabled:cursor-not-allowed peer-disabled:opacity-60"
                            >
                              <div className="flex items-center gap-2 mb-1">
                                <span className="font-semibold">{template.label}</span>
                              </div>
                              <p className="text-sm text-muted-foreground">
                                {template.description}
                              </p>
                              {template.disabled && "unavailable" in template && (
                                <p className="mt-1 text-sm">{template.unavailable}</p>
                              )}
                            </Label>
                          </div>
                        ))}
                      </RadioGroup>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              {profileSelected && canUseSelectedProfile && (
                <div className="mt-4 space-y-3 rounded-md border p-4">
                  <p>
                    {t("accounting.pilot.company", {
                      name: activeWorkspace?.legalName ?? activeWorkspace?.name,
                      version: germanSelected
                        ? GERMAN_ACCOUNTING_PROFILE_VERSION
                        : VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
                    })}
                  </p>
                  <Label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      checked={profileConfirmed}
                      onChange={(event) => {
                        const entityId = activeWorkspace?.legalEntityId;
                        setConfirmation(
                          event.target.checked && entityId
                            ? { entityId, year: confirmationYear }
                            : undefined
                        );
                      }}
                    />
                    {germanSelected
                      ? t("accounting.germanProfile.confirmAccountant", { year: germanFiscalYear })
                      : t("accounting.pilot.confirmAccountant", {
                          year: VIETNAMESE_ACCOUNTING_FISCAL_YEAR,
                        })}
                  </Label>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Summary */}
          <Card className="border-primary/50 bg-primary/5">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-primary" />
                {t("accounting.setup.next.title")}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {profileSelected ? (
                <p className="text-sm">
                  {germanSelected
                    ? t("accounting.germanProfile.next", { year: germanFiscalYear })
                    : t("accounting.pilot.next", { year: VIETNAMESE_ACCOUNTING_FISCAL_YEAR })}
                </p>
              ) : (
                <ul className="space-y-2 text-sm">
                  <li className="flex items-start gap-2">
                    <span className="text-primary mt-0.5">•</span>
                    <span>{t("accounting.setup.next.line1")}</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-primary mt-0.5">•</span>
                    <span>{t("accounting.setup.next.line2")}</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-primary mt-0.5">•</span>
                    <span>{t("accounting.setup.next.line3")}</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="text-primary mt-0.5">•</span>
                    <span>{t("accounting.setup.next.line4")}</span>
                  </li>
                </ul>
              )}
            </CardContent>
          </Card>

          {/* Actions */}
          <div className="flex justify-end gap-3">
            <Button type="button" variant="outline" onClick={() => navigate("/")}>
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={
                setupMutation.isPending ||
                (profileSelected && (!canUseSelectedProfile || !profileConfirmed))
              }
            >
              {setupMutation.isPending
                ? t("accounting.setup.settingUp")
                : t("accounting.setup.complete")}
            </Button>
          </div>
        </form>
      </Form>
    </div>
  );
};
