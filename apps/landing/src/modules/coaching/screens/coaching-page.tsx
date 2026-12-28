import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { coachingAlternates, coachingRoute } from "../coaching-routes";
import type { LucideIcon } from "lucide-react";
import {
  CalendarCheck,
  ClipboardList,
  CreditCard,
  FileSignature,
  FolderLock,
  Globe,
  Languages,
  MessageSquareText,
  Sparkles,
  Users,
  Video,
} from "lucide-react";
import {
  corelyLocaleDetails,
  corelyLocales,
  normalizeCorelyLocale,
  type CorelyLocale,
} from "@corely/contracts/localization";
import {
  loadFocusedLocale,
  persistFocusedLocale,
} from "@corely/web-shared/session/focused-locale.ts";
import { Container } from "@/shared/components/Container";
import { useHydrated } from "@/shared/lib/use-hydrated";
import { buttonVariants } from "@/shared/ui/button";
import { Seo } from "@/shared/seo/Seo";
import { pageMetadata } from "@/shared/seo/pages";
import { coachingEn, loadCoachingCopy, type CoachingCopy } from "../coaching-copy";

const requestAccess = "mailto:hello@corely.one?subject=Corely%20for%20coaches";
// Translated labels can be long: let call-to-action buttons wrap and fill narrow screens.
const ctaFit = "h-auto min-h-12 w-full whitespace-normal py-3 text-center sm:w-auto";
const stepIcons: LucideIcon[] = [
  CreditCard,
  FileSignature,
  ClipboardList,
  Video,
  MessageSquareText,
  FolderLock,
];
const privacyIcons: LucideIcon[] = [FolderLock, Sparkles];
const nextIcons: LucideIcon[] = [CalendarCheck, Users, Languages];

function initialLocale(): CorelyLocale {
  if (typeof window === "undefined") {
    return "en";
  }
  const hint = new URLSearchParams(window.location.search).get("lang");
  return normalizeCorelyLocale(hint) ?? loadFocusedLocale();
}

/**
 * Follows the language chosen on the homepage, with a picker for direct visits.
 * A language is saved and marked on the document only once its copy has loaded;
 * if loading fails, the picker returns to the language still on screen.
 */
function useCoachingCopy() {
  const hydrated = useHydrated();
  const { pathname } = useLocation();
  const route = coachingRoute(pathname) ?? coachingRoute("/coaching");
  const [locale, setLocale] = useState<CorelyLocale>(() =>
    route.locale === "en" ? initialLocale() : route.locale
  );
  const [copy, setCopy] = useState<CoachingCopy>(route.copy);
  const shownLocale = useRef<CorelyLocale>(route.locale);
  const pickedLocale = useRef<CorelyLocale | null>(null);

  useEffect(() => {
    let active = true;
    loadCoachingCopy(locale)
      .then((loaded) => {
        if (!active) {
          return;
        }
        setCopy(loaded);
        shownLocale.current = locale;
        document.documentElement.lang = locale;
        if (pickedLocale.current === locale) {
          persistFocusedLocale(locale);
          pickedLocale.current = null;
        }
      })
      .catch(() => {
        if (active) {
          pickedLocale.current = null;
          setLocale(shownLocale.current);
        }
      });
    return () => {
      active = false;
    };
  }, [locale]);

  // Other secondary pages are English; restore it when leaving.
  useEffect(
    () => () => {
      document.documentElement.lang = "en";
    },
    []
  );

  const changeLocale = (next: CorelyLocale) => {
    const target = coachingAlternates[next as keyof typeof coachingAlternates];
    if (target && target !== pathname) {
      persistFocusedLocale(next);
      window.location.assign(target);
      return;
    }
    pickedLocale.current = next;
    setLocale(next);
  };

  return {
    locale: hydrated ? locale : route.locale,
    copy,
    changeLocale,
    canonicalPath: coachingAlternates[route.locale],
  };
}

function LanguagePicker({
  locale,
  onChange,
}: {
  locale: CorelyLocale;
  onChange: (locale: CorelyLocale) => void;
}) {
  return (
    <label className="inline-flex items-center gap-2 rounded-full border border-border bg-background px-3 py-1.5 text-sm text-muted-foreground focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent">
      <Globe className="h-4 w-4" aria-hidden="true" />
      <span className="sr-only">{corelyLocaleDetails[locale].label}</span>
      <select
        className="min-h-[28px] cursor-pointer bg-transparent pr-1 text-foreground focus:outline-none"
        value={locale}
        onChange={(event) => {
          const next = normalizeCorelyLocale(event.target.value);
          if (next) {
            onChange(next);
          }
        }}
      >
        {corelyLocales.map((entry) => (
          <option key={entry} value={entry} lang={entry}>
            {corelyLocaleDetails[entry].name}
          </option>
        ))}
      </select>
    </label>
  );
}

function TimelinePreview({ copy }: { copy: CoachingCopy["preview"] }) {
  const lastIndex = copy.timeline.length - 1;
  return (
    <figure
      className="rounded-2xl border border-border bg-background p-5 shadow-elevated sm:p-7"
      aria-label={copy.label}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-5">
        <div>
          <p className="text-xs font-medium text-muted-foreground">{copy.kicker}</p>
          <p className="mt-1 text-lg font-semibold">{copy.title}</p>
          <p className="mt-1 text-sm text-muted-foreground">{copy.time}</p>
        </div>
        <span className="rounded-full bg-accent/10 px-3 py-1 text-xs font-semibold text-accent">
          {copy.status}
        </span>
      </div>
      <ol className="mt-5 space-y-3">
        {copy.timeline.map((label, index) => {
          const done = index < lastIndex;
          return (
            <li key={label} className="flex items-center gap-3 text-sm">
              <span
                aria-hidden="true"
                className={
                  done
                    ? "flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-[11px] font-bold text-accent-foreground"
                    : "h-6 w-6 shrink-0 rounded-full border-2 border-dashed border-accent/60"
                }
              >
                {done ? "✓" : null}
              </span>
              <span className={done ? "" : "text-muted-foreground"}>
                {label}
                <span className="sr-only"> ({done ? copy.done : copy.next})</span>
              </span>
            </li>
          );
        })}
      </ol>
      <div className="mt-6 flex items-start gap-3 rounded-xl bg-primary p-4 text-primary-foreground">
        <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
        <p className="text-sm leading-relaxed">
          <span className="font-semibold">{copy.aiLead} </span>
          <span className="opacity-80">{copy.aiText}</span>
        </p>
      </div>
      <figcaption className="mt-4 text-xs text-muted-foreground">{copy.caption}</figcaption>
    </figure>
  );
}

export function CoachingPage() {
  const { locale, copy, changeLocale, canonicalPath } = useCoachingCopy();
  const { hero, workflow, privacy, next, faq, closing } = copy;

  return (
    <>
      <Seo
        {...pageMetadata["/coaching"]}
        {...copy.meta}
        canonicalPath={canonicalPath}
        alternates={coachingAlternates}
      />

      <section className="pb-12 pt-8 md:pb-20 md:pt-12" aria-labelledby="coaching-title">
        <Container>
          <div className="mb-8 flex justify-end md:mb-10">
            <div className="space-y-2">
              <LanguagePicker locale={locale} onChange={changeLocale} />
              <div className="flex flex-wrap gap-3 text-xs">
                {(["en", "de", "vi"] as const).map((language) => (
                  <a
                    className="underline"
                    key={language}
                    href={coachingAlternates[language]}
                    lang={language}
                    hrefLang={language}
                    aria-current={
                      canonicalPath === coachingAlternates[language] ? "page" : undefined
                    }
                  >
                    {corelyLocaleDetails[language].name}
                  </a>
                ))}
              </div>
            </div>
          </div>
          <div className="grid gap-10 lg:grid-cols-[1.1fr_1fr] lg:items-center lg:gap-16">
            <div>
              <p className="mb-5 text-sm font-semibold uppercase tracking-[0.18em] text-foreground">
                {hero.eyebrow}
              </p>
              <h1
                id="coaching-title"
                className="max-w-[18ch] text-4xl font-semibold leading-[1.08] tracking-tight sm:text-5xl lg:text-6xl"
              >
                {hero.titleLine1}
                <br />
                <span className="text-accent">{hero.titleLine2}</span>
              </h1>
              <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted-foreground">
                {hero.lead}
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <a
                  className={buttonVariants({ variant: "accent", size: "lg", className: ctaFit })}
                  href={requestAccess}
                >
                  {hero.primaryCta}
                </a>
                <a
                  className={buttonVariants({ variant: "outline", size: "lg", className: ctaFit })}
                  href="#workflow"
                >
                  {hero.secondaryCta}
                </a>
              </div>
              <p className="mt-6 text-sm text-muted-foreground">{hero.audience}</p>
            </div>
            <TimelinePreview copy={copy.preview} />
          </div>
        </Container>
      </section>

      <section
        id="workflow"
        className="scroll-mt-24 border-y border-border bg-panel/70 py-14 md:py-20"
        aria-labelledby="workflow-title"
      >
        <Container>
          <div className="grid gap-8 lg:grid-cols-2 lg:gap-20">
            <div>
              <p className="mb-4 text-sm font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                {workflow.eyebrow}
              </p>
              <h2 id="workflow-title" className="text-h2">
                {workflow.titleLine1}
                <br className="hidden sm:block" /> {workflow.titleLine2}
              </h2>
            </div>
            <div className="space-y-5 text-base leading-relaxed text-muted-foreground">
              {workflow.body.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
            </div>
          </div>
          <ol className="mt-12 grid gap-x-10 gap-y-12 md:grid-cols-2 lg:grid-cols-3">
            {workflow.steps.map(({ title, description, detail }, index) => {
              const Icon = stepIcons[index];
              return (
                <li key={title} className="border-t border-border pt-6">
                  <div className="mb-5 flex items-center gap-3">
                    <Icon className="h-6 w-6 text-accent" aria-hidden="true" />
                    <span className="text-sm font-semibold text-muted-foreground">
                      {workflow.stepLabel.replace("{n}", String(index + 1))}
                    </span>
                  </div>
                  <h3 className="mb-3 text-xl font-semibold">{title}</h3>
                  <p className="text-base leading-relaxed text-muted-foreground">{description}</p>
                  <p className="mt-5 text-sm font-medium">{detail}</p>
                </li>
              );
            })}
          </ol>
        </Container>
      </section>

      <section className="py-14 md:py-20" aria-labelledby="private-title">
        <Container>
          <div className="grid gap-10 lg:grid-cols-3 lg:gap-12">
            <div>
              <p className="mb-4 text-sm font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                {privacy.eyebrow}
              </p>
              <h2 id="private-title" className="text-h2">
                {privacy.title}
              </h2>
            </div>
            {privacy.items.map(({ title, description }, index) => {
              const Icon = privacyIcons[index];
              return (
                <article key={title} className="border-t border-border pt-6">
                  <Icon className="mb-5 h-6 w-6 text-accent" aria-hidden="true" />
                  <h3 className="mb-3 text-xl font-semibold">{title}</h3>
                  <p className="text-base leading-relaxed text-muted-foreground">{description}</p>
                </article>
              );
            })}
          </div>
        </Container>
      </section>

      <section
        className="border-y border-border bg-panel/70 py-14 md:py-20"
        aria-labelledby="next-title"
      >
        <Container>
          <div className="mb-10 grid gap-6 lg:grid-cols-2 lg:gap-20">
            <div>
              <p className="mb-4 text-sm font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                {next.eyebrow}
              </p>
              <h2 id="next-title" className="text-h2">
                {next.title}
              </h2>
            </div>
            <p className="text-base leading-relaxed text-muted-foreground lg:self-end">
              {next.body}
            </p>
          </div>
          <div className="grid gap-10 md:grid-cols-3">
            {next.items.map(({ title, description }, index) => {
              const Icon = nextIcons[index];
              return (
                <article key={title} className="border-t border-dashed border-border pt-6">
                  <p className="mb-3 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    {next.badge}
                  </p>
                  <h3 className="mb-3 text-xl font-semibold">{title}</h3>
                  <p className="text-base leading-relaxed text-muted-foreground">{description}</p>
                </article>
              );
            })}
          </div>
        </Container>
      </section>

      <section className="py-14 md:py-20" aria-labelledby="questions-title">
        <Container className="grid gap-8 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20">
          <h2 id="questions-title" className="text-h2">
            {faq.title}
          </h2>
          <div className="divide-y divide-border border-y border-border">
            {faq.items.map(([question, answer]) => (
              <details key={question} className="group py-5">
                <summary className="cursor-pointer rounded-sm text-base font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">
                  {question}
                </summary>
                <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground">
                  {answer}
                </p>
              </details>
            ))}
          </div>
        </Container>
      </section>

      <section className="pb-16 md:pb-24" aria-labelledby="coaching-access-title">
        <Container>
          <div className="rounded-3xl bg-primary p-6 text-primary-foreground sm:p-8 md:p-14">
            <div className="grid gap-8 lg:grid-cols-[1fr_auto] lg:items-center">
              <div>
                <h2 id="coaching-access-title" className="text-h2">
                  {closing.title}
                </h2>
                <p className="mt-4 max-w-2xl text-base leading-relaxed opacity-80">
                  {closing.body}
                </p>
              </div>
              <a
                className={buttonVariants({ variant: "accent", size: "lg", className: ctaFit })}
                href={requestAccess}
              >
                {closing.cta}
              </a>
            </div>
          </div>
        </Container>
      </section>
    </>
  );
}
