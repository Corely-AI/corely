import React from "react";
import type { AppCatalogItem, AppLaunchId } from "@corely/contracts";
import bookingMark from "../../../../assets/app-icons/booking.svg";
import cashManagementMark from "../../../../assets/app-icons/cash-management.svg";
import classesMark from "../../../../assets/app-icons/classes.svg";
import cmsMark from "../../../../assets/app-icons/cms.svg";
import coachingMark from "../../../../assets/app-icons/coaching.svg";
import crmMark from "../../../../assets/app-icons/crm.svg";
import customersMark from "../../../../assets/app-icons/customers.svg";
import expensesMark from "../../../../assets/app-icons/expenses.svg";
import formsMark from "../../../../assets/app-icons/forms.svg";
import importsMark from "../../../../assets/app-icons/imports.svg";
import invoicesMark from "../../../../assets/app-icons/invoices.svg";
import issuesMark from "../../../../assets/app-icons/issues.svg";
import knowledgeMark from "../../../../assets/app-icons/knowledge.svg";
import peopleMark from "../../../../assets/app-icons/people.svg";
import portfolioMark from "../../../../assets/app-icons/portfolio.svg";
import productsMark from "../../../../assets/app-icons/products.svg";
import purchasingMark from "../../../../assets/app-icons/purchasing.svg";
import rentalsMark from "../../../../assets/app-icons/rentals.svg";
import requestsMark from "../../../../assets/app-icons/requests.svg";
import salesMark from "../../../../assets/app-icons/sales.svg";
import signMark from "../../../../assets/app-icons/sign.svg";
import tasksMark from "../../../../assets/app-icons/tasks.svg";
import taxMark from "../../../../assets/app-icons/tax.svg";
import websitesMark from "../../../../assets/app-icons/websites.svg";
import { getIconByName } from "../shared/utils/iconMapping";

const appMarks = new Map<string, string>([
  ["booking", bookingMark],
  ["cash-management", cashManagementMark],
  ["catalog", productsMark],
  ["classes", classesMark],
  ["cms", cmsMark],
  ["coaching-engagements", coachingMark],
  ["crm", crmMark],
  ["expenses", expensesMark],
  ["forms", formsMark],
  ["import", importsMark],
  ["invoices", invoicesMark],
  ["issues", issuesMark],
  ["knowledge", knowledgeMark],
  ["parties", customersMark],
  ["people", peopleMark],
  ["portfolio", portfolioMark],
  ["purchasing", purchasingMark],
  ["rentals", rentalsMark],
  ["requests", requestsMark],
  ["sales", salesMark],
  ["sign", signMark],
  ["tasks", tasksMark],
  ["tax", taxMark],
  ["website", websitesMark],
]);

type LogoMetadata = NonNullable<AppCatalogItem["directory"]>["logo"];
const tones = {
  primary: "bg-primary/10 text-primary",
  accent: "bg-accent text-accent-foreground",
  muted: "bg-muted text-foreground",
};

export function FocusedAppIdentity({ app, label }: { app: AppLaunchId; label: string }) {
  return (
    <>
      <AppLogo appId={app === "invoice" ? "invoices" : "people"} compact />
      <span className="text-lg font-semibold">{label}</span>
    </>
  );
}
/** Decorative mark; the adjacent app name provides the accessible label. */
export function AppLogo({
  appId,
  logo,
  iconKey = "Package",
  compact = false,
}: {
  appId: string;
  logo?: LogoMetadata;
  iconKey?: string;
  compact?: boolean;
}) {
  const mark = appMarks.get(appId);
  if (mark) {
    const size = compact ? 32 : 44;
    return <img src={mark} alt="" width={size} height={size} className="block shrink-0" />;
  }

  const Icon = getIconByName(logo?.iconKey ?? iconKey);
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-lg ${compact ? "h-8 w-8" : "h-11 w-11"} ${tones[logo?.tone ?? "primary"]}`}
    >
      <Icon className={compact ? "h-4 w-4" : "h-6 w-6"} strokeWidth={1.75} />
    </span>
  );
}
