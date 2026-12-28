import { siteConfig } from "@/shared/lib/site";
import { useRef, useState } from "react";
import { NavLink } from "react-router-dom";
import { Menu, X } from "lucide-react";
import { buttonVariants } from "@/shared/ui/button";
import { cn } from "@/shared/lib/utils";
import { Logo } from "@/shared/components/Logo";
import { primaryNav } from "@/shared/lib/site";

export function SiteHeader() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);

  return (
    <header
      className="sticky top-0 z-40 border-b border-border bg-background/80 backdrop-blur"
      onKeyDown={(event) => {
        if (event.key === "Escape" && mobileMenuOpen) {
          setMobileMenuOpen(false);
          menuButton.current?.focus();
        }
      }}
    >
      <div className="container flex h-16 items-center justify-between gap-4">
        <a href="/" className="flex items-center gap-2">
          <Logo />
        </a>
        <nav
          aria-label="Primary navigation"
          className="hidden items-center gap-6 text-sm font-medium text-muted-foreground lg:flex"
        >
          {primaryNav.map((item) => (
            <NavLink
              caseSensitive
              key={item.href}
              to={item.href}
              className={({ isActive }) =>
                cn(
                  "transition-colors hover:text-foreground",
                  isActive ? "text-foreground" : "text-muted-foreground"
                )
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <a
            className={cn(
              buttonVariants({ variant: "ghost", size: "sm" }),
              "hidden xl:inline-flex"
            )}
            href={siteConfig.social.docs}
          >
            Read docs
          </a>
          <a
            className={buttonVariants({ variant: "accent", className: "hidden sm:inline-flex" })}
            href="mailto:hello@corely.one"
          >
            Get early access
          </a>
          <button
            type="button"
            ref={menuButton}
            className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-input bg-background lg:hidden"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            aria-label="Toggle menu"
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-navigation"
          >
            {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {mobileMenuOpen && (
        <div
          id="mobile-navigation"
          className="fixed inset-x-0 top-16 z-50 max-h-[calc(100dvh-4rem)] overflow-y-auto border-b border-border bg-background p-6 shadow-lg lg:hidden"
        >
          <nav aria-label="Mobile navigation" className="flex flex-col gap-1">
            {primaryNav.map((item) => (
              <NavLink
                caseSensitive
                key={item.href}
                to={item.href}
                className={({ isActive }) =>
                  cn(
                    "flex min-h-11 items-center text-base font-medium transition-colors hover:text-foreground",
                    isActive ? "text-foreground" : "text-muted-foreground"
                  )
                }
                onClick={() => setMobileMenuOpen(false)}
              >
                {item.label}
              </NavLink>
            ))}
            <hr className="border-border" />
            <a
              className="flex min-h-11 items-center text-base font-medium text-muted-foreground hover:text-foreground"
              href={siteConfig.social.docs}
            >
              Read docs
            </a>
            <a className={buttonVariants({ variant: "accent" })} href="mailto:hello@corely.one">
              Request access
            </a>
          </nav>
        </div>
      )}
    </header>
  );
}
