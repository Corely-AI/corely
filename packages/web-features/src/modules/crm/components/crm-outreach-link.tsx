import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@corely/ui";
import type { CrmMailRecordTarget } from "@corely/contracts";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";

export function CrmOutreachLink({
  target,
  email,
}: {
  target: CrmMailRecordTarget;
  email?: string | null;
}) {
  const { t } = useTranslation();
  const { data } = useEffectivePermissions();
  const allowed = [
    "crm.mail.send",
    "crm.deals.read",
    "crm.activities.read",
    "crm.activities.manage",
    "party.customers.read",
  ].every((permission) => hasPermission(data?.permissions, permission));
  if (!allowed) {
    return null;
  }
  const query = new URLSearchParams({ record: target.type, recordId: target.id });
  return (
    <Button asChild variant="outline">
      <Link to={"/crm/mail?" + query.toString()} state={{ recipient: email }}>
        {t("crm.mail.compose")}
      </Link>
    </Button>
  );
}
