import { ArrowLeft } from "lucide-react";
import type { ComponentPropsWithoutRef, ReactNode, Ref } from "react";
import { Link } from "react-router-dom";
import { Button } from "@corely/ui";
import { cn } from "@corely/web-shared/shared/lib/utils";

export function PageLayout({ className, ...props }: ComponentPropsWithoutRef<"div">) {
  return (
    <div
      className={cn(
        "min-w-0 space-y-5 px-4 py-5 sm:px-5 sm:py-6 lg:space-y-6 lg:p-8 animate-fade-in motion-reduce:animate-none",
        className
      )}
      {...props}
    />
  );
}

type PageHeaderProps = {
  title: string;
  subtitle?: string;
  back?: { label: string } & ({ to: string } | { onClick: () => void });
  actions?: ReactNode;
  titleTestId?: string;
  /** Makes the title a programmatic focus target, e.g. after a command closes its dialog. */
  titleRef?: Ref<HTMLHeadingElement>;
};

export function PageHeader({
  title,
  subtitle,
  back,
  actions,
  titleTestId,
  titleRef,
}: PageHeaderProps) {
  return (
    <header className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
      <div className="flex min-w-0 items-start gap-3 lg:flex-1">
        {back && (
          <Button
            asChild={"to" in back}
            variant="ghost"
            size="icon"
            className="shrink-0"
            aria-label={back.label}
            onClick={"onClick" in back ? back.onClick : undefined}
          >
            {"to" in back ? (
              <Link to={back.to}>
                <ArrowLeft className="size-5" aria-hidden="true" />
              </Link>
            ) : (
              <ArrowLeft className="size-5" aria-hidden="true" />
            )}
          </Button>
        )}
        <div className="min-w-0">
          <h1
            ref={titleRef}
            tabIndex={titleRef ? -1 : undefined}
            className="break-words text-h1 text-foreground"
            data-testid={titleTestId}
          >
            {title}
          </h1>
          {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
        </div>
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 lg:max-w-[55%] lg:justify-end">
          {actions}
        </div>
      )}
    </header>
  );
}
