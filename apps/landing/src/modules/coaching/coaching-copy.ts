import type { CorelyLocale } from "@corely/contracts/localization";
import coachingDe from "./copy/de";
import coachingVi from "./copy/vi";
import { coachingEn } from "./copy/en";

type Item = { title: string; description: string };

export type CoachingCopy = {
  meta: { title: string; description: string };
  hero: {
    eyebrow: string;
    titleLine1: string;
    titleLine2: string;
    lead: string;
    primaryCta: string;
    secondaryCta: string;
    audience: string;
  };
  preview: {
    label: string;
    kicker: string;
    title: string;
    time: string;
    status: string;
    /** Five milestones: paid, signed, prepared, link sent, debrief due. */
    timeline: [string, string, string, string, string];
    done: string;
    next: string;
    aiLead: string;
    aiText: string;
    caption: string;
  };
  workflow: {
    eyebrow: string;
    titleLine1: string;
    titleLine2: string;
    body: [string, string];
    /** "{n}" is replaced with the step number. */
    stepLabel: string;
    /** Book and pay, invoice and contract, preparation, meeting link, debrief, documents. */
    steps: [
      Item & { detail: string },
      Item & { detail: string },
      Item & { detail: string },
      Item & { detail: string },
      Item & { detail: string },
      Item & { detail: string },
    ];
  };
  privacy: { eyebrow: string; title: string; items: [Item, Item] };
  next: {
    eyebrow: string;
    title: string;
    body: string;
    badge: string;
    /** Programmes, client AI, community translations. */
    items: [Item, Item, Item];
  };
  faq: { title: string; items: [string, string][] };
  closing: { title: string; body: string; cta: string };
};

const translations = import.meta.glob<CoachingCopy>(
  ["./copy/*.ts", "!./copy/en.ts", "!./copy/de.ts", "!./copy/vi.ts"],
  {
    import: "default",
  }
);

export { coachingDe, coachingEn, coachingVi };

/** Loads one language on demand; English is bundled as the fallback. */
export async function loadCoachingCopy(locale: CorelyLocale): Promise<CoachingCopy> {
  if (locale === "en") {
    return coachingEn;
  }
  if (locale === "de") {
    return coachingDe;
  }
  if (locale === "vi") {
    return coachingVi;
  }
  const load = translations[`./copy/${locale}.ts`];
  return load ? load() : coachingEn;
}
