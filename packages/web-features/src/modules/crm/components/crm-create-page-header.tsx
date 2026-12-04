import { ArrowLeft } from "lucide-react";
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
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
      <div className="flex min-w-0 items-start gap-3 lg:flex-1">
        <Button
          variant="ghost"
          size="icon"
          className="shrink-0"
          aria-label={t("common.back")}
          onClick={onBack}
        >
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div className="min-w-0">
          <h1 className="text-h1 text-foreground break-words">{title}</h1>
          <p className="text-muted-foreground">{subtitle}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 lg:shrink-0">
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
      </div>
    </div>
  );
}
