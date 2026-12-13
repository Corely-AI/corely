import { PageHeader } from "@corely/web-shared/shared/crud";
import { useTranslation } from "react-i18next";
import { Button } from "@corely/ui";

type Props = {
  title: string;
  subtitle: string;
  onBack: () => void;
  onSubmit: () => void;
  submitLabel: string;
  submitTestId: string;
  isPending: boolean;
  disabled?: boolean;
};

export function CrmCreatePageHeader({
  title,
  subtitle,
  onBack,
  onSubmit,
  submitLabel,
  submitTestId,
  isPending,
  disabled,
}: Props) {
  const { t } = useTranslation();
  return (
    <PageHeader
      title={title}
      subtitle={subtitle}
      back={{ onClick: onBack, label: t("common.back") }}
      actions={
        <>
          <Button variant="outline" onClick={onBack} disabled={isPending}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="accent"
            onClick={onSubmit}
            disabled={disabled || isPending}
            data-testid={submitTestId}
          >
            {isPending ? t("common.saving") : submitLabel}
          </Button>
        </>
      }
    />
  );
}
