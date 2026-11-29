import { cn } from "@/shared/lib/utils";
import "./brand-mark.css";

interface LogoProps {
  className?: string;
  showWordmark?: boolean;
}

export function Logo({ className, showWordmark = true }: LogoProps) {
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <span
        className="brand-mark"
        aria-hidden={showWordmark || undefined}
        role={showWordmark ? undefined : "img"}
        aria-label={showWordmark ? undefined : "Corely"}
      />
      {showWordmark ? <span className="text-sm font-semibold tracking-wide">Corely</span> : null}
    </div>
  );
}
