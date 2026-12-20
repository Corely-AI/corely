import { WorkspaceAddressSchema } from "@corely/contracts";
import { useTranslation } from "react-i18next";
import { useInvoiceWorkspace } from "../invoice-runtime";

export function InvoiceSellerPreview() {
  const { t } = useTranslation();
  const { activeWorkspace } = useInvoiceWorkspace();
  const legalName = activeWorkspace?.legalName?.trim();
  const parsedAddress = WorkspaceAddressSchema.safeParse(activeWorkspace?.address);
  const address = parsedAddress.data;
  const addressLine = [
    address?.line1,
    address?.line2,
    [address?.postalCode, address?.city].filter(Boolean).join(" "),
    address?.countryCode,
  ]
    .filter(Boolean)
    .join(", ");
  const hasSellerProfile = Boolean(legalName && address?.line1.trim() && address.city.trim());

  return (
    <div className="border-b border-dashed border-border pb-4 text-sm text-muted-foreground">
      {legalName && <span>{legalName}</span>}
      {hasSellerProfile && <span> | {addressLine}</span>}
      {!hasSellerProfile && (
        <p>
          {t(
            "invoices.sellerProfileMissing",
            "Complete the seller name and address in this workspace’s settings."
          )}
        </p>
      )}
    </div>
  );
}
