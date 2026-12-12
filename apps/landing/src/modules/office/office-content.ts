/**
 * Shared facts for the Corely Office service pages.
 *
 * Every locale renders the same layout from these facts plus its copy catalog in
 * `copy/`. Change scope, contact or pricing here once instead of per language.
 * The renderer runs in Node at build time and in the browser-free Vite plugin, so
 * keep this module free of DOM and import.meta access.
 */

export const officeLocales = ["vi", "de", "en"] as const;
export type OfficeLocale = (typeof officeLocales)[number];

export type OfficeInterest = "monthly" | "setup" | "unsure";

/** Text with optional inline links. Links are same-page anchors or site paths. */
export type RichText = readonly (string | { readonly text: string; readonly href: string })[];

export const officeService = {
  name: "Corely Office",
  origin: "https://corely.one",
  paths: {
    vi: "/vi/corely-office",
    de: "/de/corely-office",
    en: "/office",
  } satisfies Record<OfficeLocale, string>,
  /** `x-default` points to the English page. */
  defaultLocale: "en" as OfficeLocale,
  /**
   * Active contact mode. `direct` is the explicit launch variant without a form:
   * email and WhatsApp links only, and the page never confirms delivery. Switch
   * only after a server-side inquiry destination has been approved and verified
   * with a synthetic request.
   */
  contactMode: "direct" as const,
  /** Must be confirmed as monitored for Office inquiries before release. */
  contactEmail: "hi@corely.one",
  /** WhatsApp chat for Office inquiries; `e164` without "+" builds the wa.me link. */
  whatsapp: { e164: "+4915121751791", display: "+49 1512 1751791" },
  /**
   * Pilot prices are not approved for publication. While false, the pages show
   * "Request pilot pricing" and contain no numeric prices, limits or Offer data.
   */
  pricingApproved: false,
  /** The pilot runs in Berlin; other businesses may ask about fit. */
  areaServed: { type: "City", name: "Berlin", country: "DE" },
  organization: {
    id: "https://corely.one/#organization",
    name: "Corely",
    url: "https://corely.one/",
  },
  socialImage: {
    vi: "/office/corely-office-vi.png",
    de: "/office/corely-office-de.png",
    en: "/office/corely-office-en.png",
    width: 1200,
    height: 630,
  },
  /** Illustrative handover excerpts. Fictional; shown in their own language on every page. */
  example: {
    vi: {
      lang: "vi",
      title: "Chủ tiệm · Tháng 11",
      text: "Đã nhận 22/24 chứng từ. Còn thiếu hóa đơn nhà cung cấp ngày 12/11 và báo cáo thanh toán thẻ tháng 11. Chưa gửi cho văn phòng thuế.",
    },
    de: {
      lang: "de",
      title: "Für die Kanzlei · November",
      text: "22 von 24 Unterlagen liegen vor. Offen: Lieferantenrechnung vom 12.11. und Kartenumsatzbericht für November. Entwurf – noch nicht freigegeben oder versandt.",
    },
  },
} as const;

export const officeLanguageNames: Record<OfficeLocale, string> = {
  vi: "Tiếng Việt",
  de: "Deutsch",
  en: "English",
};

export function officeUrl(locale: OfficeLocale) {
  return `${officeService.origin}${officeService.paths[locale]}`;
}

export interface OfficeCopy {
  meta: {
    title: string;
    description: string;
    imageAlt: string;
  };
  chrome: {
    skipLink: string;
    homeLabel: string;
    languageNav: string;
  };
  hero: {
    eyebrow: string;
    heading: string;
    lead: string;
    primaryCta: string;
    secondaryCta: string;
    ctaNote: string;
    facts: readonly string[];
  };
  who: {
    eyebrow: string;
    heading: string;
    problem: string;
    pilot: string;
    takeover: string;
    remote: string;
  };
  how: {
    eyebrow: string;
    heading: string;
    steps: readonly { title: string; text: string }[];
    note: string;
  };
  example: {
    eyebrow: string;
    heading: string;
    label: string;
    intro: string;
    ownerLabel: string;
    adviserLabel: string;
    statusHeading: string;
    statuses: readonly { label: string; value: string; state: "done" | "open" }[];
    note: string;
  };
  offer: {
    eyebrow: string;
    heading: string;
    intro: string;
    priceOnRequest: string;
    monthly: OfferCopy;
    setup: OfferCopy;
    volumeNote: string;
  };
  scope: {
    eyebrow: string;
    heading: string;
    intro: string;
    columns: readonly { title: string; items: readonly string[] }[];
    excluded: string;
  };
  faq: {
    eyebrow: string;
    heading: string;
    items: readonly { question: string; answer: RichText }[];
  };
  contact: {
    eyebrow: string;
    heading: string;
    intro: string;
    warning: string;
    emailButton: string;
    copyLabel: string;
    copyButton: string;
    copied: string;
    copyFailed: string;
    noBooking: string;
    whatsappButton: string;
    whatsappLabel: string;
    /** Prefilled, non-sensitive WhatsApp message. */
    whatsappText: string;
    whatsappNote: string;
    privacy: RichText;
    mail: {
      subject: Record<OfficeInterest, string>;
      body: string;
    };
  };
  footer: {
    about: string;
    home: string;
    privacy: string;
    terms: string;
    legalLanguageNote?: string;
  };
}

export interface OfferCopy {
  name: string;
  tag: string;
  items: readonly string[];
  cta: string;
}

export function officeMailto(copy: OfficeCopy, interest: OfficeInterest) {
  const subject = encodeURIComponent(copy.contact.mail.subject[interest]);
  const body = encodeURIComponent(copy.contact.mail.body);
  return `mailto:${officeService.contactEmail}?subject=${subject}&body=${body}`;
}

export function officeWhatsapp(copy: OfficeCopy) {
  const number = officeService.whatsapp.e164.replace(/^\+/, "");
  return `https://wa.me/${number}?text=${encodeURIComponent(copy.contact.whatsappText)}`;
}
