import { de, deMonthly } from "./copy/de";
import { en, enMonthly } from "./copy/en";
import { vi, viMonthly, monthlyConversation } from "./copy/vi";
import {
  officeAmount,
  officeLanguageNames,
  officeLocales,
  officeMailto,
  officeService,
  officeSocialImage,
  officeUrl,
  officeWhatsapp,
  type MonthlyOfficeCopy,
  type OfferCopy,
  type OfficeCopy,
  type OfficeInterest,
  type OfficeLocale,
  type RichText,
} from "./office-content";

export const officeCopy: Record<OfficeLocale, OfficeCopy> = { vi, de, en };

export const officeMonthlyCopy: Record<OfficeLocale, MonthlyOfficeCopy> = {
  vi: viMonthly,
  de: deMonthly,
  en: enMonthly,
};

type OfficePageCopy = OfficeCopy & { contactEmail: string };

/** Built HTML entry for each locale, relative to the landing app root. */
export const officeEntries: Record<OfficeLocale, string> = {
  vi: "vi/corely-office.html",
  de: "de/corely-office.html",
  en: "office.html",
};

export function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function rich(parts: RichText) {
  return parts
    .map((part) =>
      typeof part === "string"
        ? escapeHtml(part)
        : `<a href="${escapeHtml(part.href)}">${escapeHtml(part.text)}</a>`
    )
    .join("");
}

const icons = {
  arrow: '<path d="M5 12h14M13 6l6 6-6 6" />',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5" />',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2" /><path d="m4 7 8 6 8-6" />',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h9" />',
  info: '<circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" />',
  chat: '<path d="M4 20l1.4-4.2A8 8 0 1 1 8.3 18.7L4 20z" />',
};

function icon(name: keyof typeof icons) {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${icons[name]}</svg>`;
}

function mailLink(
  copy: OfficePageCopy,
  locale: OfficeLocale,
  interest: OfficeInterest,
  className: string,
  label: string,
  placement: string
) {
  const suffix = className.includes("btn") ? ` ${icon("mail")}` : "";
  return `<a class="${className}" href="${escapeHtml(officeMailto(copy, interest, copy.contactEmail))}" data-office-track="office_email_click" data-office-placement="${placement}" data-office-offer="${interest}" data-office-locale="${locale}">${escapeHtml(label)}${suffix}</a>`;
}

function whatsappLink(
  copy: OfficeCopy,
  locale: OfficeLocale,
  label: string,
  placement: string,
  className?: string,
  interest: OfficeInterest = "unsure"
) {
  // Buttons carry an icon; the plain number and footer links stay text-only.
  const classAttribute = className ? ` class="${className}"` : "";
  const suffix = className?.includes("btn") ? ` ${icon("chat")}` : "";
  return `<a${classAttribute} href="${escapeHtml(officeWhatsapp(copy, interest))}" target="_blank" rel="noopener noreferrer" data-office-track="office_whatsapp_click" data-office-placement="${placement}" data-office-offer="${interest}" data-office-locale="${locale}">${escapeHtml(label)}${suffix}</a>`;
}

function structuredData(locale: OfficeLocale, copy: OfficePageCopy, preview: boolean) {
  const url = officeUrl(locale);
  const serviceId = `${officeUrl(officeService.defaultLocale)}#service`;
  const graph: Record<string, unknown>[] = [
    {
      "@type": "Organization",
      "@id": officeService.organization.id,
      name: officeService.organization.name,
      url: officeService.organization.url,
      email: copy.contactEmail,
    },
    {
      "@type": "Service",
      "@id": serviceId,
      name: officeService.name,
      description: copy.hero.lead,
      provider: { "@id": officeService.organization.id },
      areaServed: preview
        ? { "@type": "Country", name: officeService.areaServed.country }
        : {
            "@type": "City",
            name: officeService.areaServed.pilot,
            containedInPlace: { "@type": "Country", name: officeService.areaServed.country },
          },
      availableLanguage: officeLocales.map((entry) => ({
        "@type": "Language",
        name: officeLanguageNames[entry],
        alternateName: entry,
      })),
    },
    {
      "@type": "WebPage",
      "@id": `${url}#webpage`,
      url,
      name: copy.meta.title,
      description: copy.meta.description,
      inLanguage: locale,
      isPartOf: {
        "@type": "WebSite",
        "@id": "https://corely.one/#website",
        url: "https://corely.one/",
      },
      mainEntity: { "@id": serviceId },
      primaryImageOfPage: `${officeService.origin}${officeSocialImage(locale, preview)}`,
    },
  ];
  // Escape "<" so the JSON can never close the script element.
  return JSON.stringify({ "@context": "https://schema.org", "@graph": graph }, null, 2).replace(
    /</g,
    "\\u003c"
  );
}

function head(locale: OfficeLocale, copy: OfficePageCopy, preview: boolean) {
  const url = officeUrl(locale);
  const image = `${officeService.origin}${officeSocialImage(locale, preview)}`;
  const title = escapeHtml(copy.meta.title);
  const description = escapeHtml(copy.meta.description);
  const imageAlt = escapeHtml(copy.meta.imageAlt);
  const alternates = [
    ...officeLocales.map(
      (entry) => `<link rel="alternate" hreflang="${entry}" href="${officeUrl(entry)}" />`
    ),
    `<link rel="alternate" hreflang="x-default" href="${officeUrl(officeService.defaultLocale)}" />`,
  ];
  const ogLocale = { vi: "vi_VN", de: "de_DE", en: "en_US" }[locale];
  const ogAlternates = officeLocales
    .filter((entry) => entry !== locale)
    .map(
      (entry) =>
        `<meta property="og:locale:alternate" content="${{ vi: "vi_VN", de: "de_DE", en: "en_US" }[entry]}" />`
    );

  return `<meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light" />
    <meta name="robots" content="${preview ? "noindex, follow" : "index, follow, max-image-preview:large"}" />
    <meta name="theme-color" content="#0f172a" />
    <title>${title}</title>
    <meta name="description" content="${description}" />
    <link rel="canonical" href="${url}" />
    ${alternates.join("\n    ")}
    <meta property="og:site_name" content="Corely" />
    <meta property="og:type" content="website" />
    <meta property="og:locale" content="${ogLocale}" />
    ${ogAlternates.join("\n    ")}
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:url" content="${url}" />
    <meta property="og:image" content="${image}" />
    <meta property="og:image:type" content="image/png" />
    <meta property="og:image:width" content="${officeService.socialImage.width}" />
    <meta property="og:image:height" content="${officeService.socialImage.height}" />
    <meta property="og:image:alt" content="${imageAlt}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${title}" />
    <meta name="twitter:description" content="${description}" />
    <meta name="twitter:image" content="${image}" />
    <meta name="twitter:image:alt" content="${imageAlt}" />
    <meta name="author" content="Corely" />
    <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png" />
    <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png" />
    <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
    <link rel="manifest" href="/site.webmanifest" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link
      href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;650;700&display=swap"
      rel="stylesheet"
    />
    <link rel="stylesheet" href="/src/modules/office/office.css" />
    <script type="application/ld+json">
${structuredData(locale, copy, preview)}
    </script>`;
}

function languageLinks(locale: OfficeLocale) {
  return officeLocales
    .map((entry) => {
      const current = entry === locale ? ' aria-current="page"' : "";
      return `<a href="${officeService.paths[entry]}" lang="${entry}" hreflang="${entry}"${current}>${officeLanguageNames[entry]}</a>`;
    })
    .join("");
}

function offerCard(
  copy: OfficePageCopy,
  locale: OfficeLocale,
  offer: OfferCopy,
  interest: Exclude<OfficeInterest, "unsure">,
  featured: boolean
) {
  const items = offer.items.map(
    (item) => `<li>${icon("check")}<span>${escapeHtml(item)}</span></li>`
  );
  return `<article class="office-offer${featured ? " featured" : ""}" aria-labelledby="offer-${interest}">
          <p class="office-tag">${escapeHtml(offer.tag)}</p>
          <h3 id="offer-${interest}">${escapeHtml(offer.name)}</h3>
          <p class="office-price">${escapeHtml(copy.offer.priceOnRequest)}</p>
          <ul class="office-checks">${items.join("")}</ul>
          ${mailLink(copy, locale, interest, featured ? "btn btn-primary" : "btn btn-outline", offer.cta, `offer-${interest}`)}
        </article>`;
}

function handoverStatuses(statuses: OfficeCopy["example"]["statuses"]) {
  return `<dl>${statuses
    .map(
      (status) =>
        `<div class="office-status-row ${status.state}"><dt>${escapeHtml(status.label)}</dt><dd>${escapeHtml(status.value)}</dd></div>`
    )
    .join("")}</dl>`;
}

function stepsList(steps: OfficeCopy["how"]["steps"]) {
  return `<ol class="office-steps">
            ${steps
              .map(
                (step, index) => `<li>
              <span class="office-step-num" aria-hidden="true">${index + 1}</span>
              <h3>${escapeHtml(step.title)}</h3>
              <p>${escapeHtml(step.text)}</p>
            </li>`
              )
              .join("\n            ")}
          </ol>`;
}

function pilotSections(locale: OfficeLocale, copy: OfficePageCopy) {
  const { hero, who, how, example, offer, scope, faq } = copy;
  const excerpts = [
    { label: example.ownerLabel, ...officeService.example.vi },
    { label: example.adviserLabel, ...officeService.example.de },
  ];
  return `      <section class="office-hero" aria-labelledby="office-heading">
        <div class="wrap office-hero-inner">
          <p class="eyebrow"><span class="dot" aria-hidden="true"></span>${escapeHtml(hero.eyebrow)}</p>
          <h1 id="office-heading">${escapeHtml(hero.heading)}</h1>
          <p class="office-lead">${escapeHtml(hero.lead)}</p>
          <div class="office-actions">
            <a class="btn btn-primary" href="#contact" data-office-track="office_contact_start" data-office-placement="hero" data-office-locale="${locale}">${escapeHtml(hero.primaryCta)} ${icon("arrow")}</a>
            <a class="btn btn-outline" href="#example">${escapeHtml(hero.secondaryCta)}</a>
          </div>
          <p class="office-note">${escapeHtml(hero.ctaNote)}</p>
          <ul class="office-facts">${hero.facts.map((fact) => `<li>${icon("check")}<span>${escapeHtml(fact)}</span></li>`).join("")}</ul>
        </div>
      </section>

      <section class="office-section" id="who" aria-labelledby="who-heading">
        <div class="wrap office-two-col">
          <div>
            <p class="eyebrow">${escapeHtml(who.eyebrow)}</p>
            <h2 id="who-heading">${escapeHtml(who.heading)}</h2>
          </div>
          <div class="office-prose">
            <p class="office-problem">${escapeHtml(who.problem)}</p>
            <p>${escapeHtml(who.pilot)}</p>
            <p>${escapeHtml(who.takeover)}</p>
            <p>${escapeHtml(who.remote)}</p>
          </div>
        </div>
      </section>

      <section class="office-section office-wash" id="how" aria-labelledby="how-heading">
        <div class="wrap">
          <p class="eyebrow">${escapeHtml(how.eyebrow)}</p>
          <h2 id="how-heading">${escapeHtml(how.heading)}</h2>
          ${stepsList(how.steps)}
          <p class="office-callout">${icon("info")}<span>${escapeHtml(how.note)}</span></p>
        </div>
      </section>

      <section class="office-section" id="example" aria-labelledby="example-heading" tabindex="-1">
        <div class="wrap">
          <p class="eyebrow">${escapeHtml(example.eyebrow)}</p>
          <h2 id="example-heading">${escapeHtml(example.heading)}</h2>
          <figure class="office-example" aria-labelledby="example-label">
            <figcaption>
              <strong class="office-badge" id="example-label">${escapeHtml(example.label)}</strong>
              <span>${escapeHtml(example.intro)}</span>
            </figcaption>
            <div class="office-excerpts">
              ${excerpts
                .map(
                  (excerpt) => `<div class="office-excerpt">
                <p class="office-excerpt-label">${escapeHtml(excerpt.label)}</p>
                <blockquote lang="${excerpt.lang}">
                  <p><strong>${escapeHtml(excerpt.title)}:</strong> ${escapeHtml(excerpt.text)}</p>
                </blockquote>
              </div>`
                )
                .join("\n              ")}
            </div>
            <div class="office-status">
              <h3>${escapeHtml(example.statusHeading)}</h3>
              ${handoverStatuses(example.statuses)}
            </div>
            <p class="office-example-note">${escapeHtml(example.note)}</p>
          </figure>
        </div>
      </section>

      <section class="office-section office-wash" id="offer" aria-labelledby="offer-heading">
        <div class="wrap">
          <p class="eyebrow">${escapeHtml(offer.eyebrow)}</p>
          <h2 id="offer-heading">${escapeHtml(offer.heading)}</h2>
          <p class="office-section-intro">${escapeHtml(offer.intro)}</p>
          <div class="office-offers">
        ${offerCard(copy, locale, offer.monthly, "monthly", true)}
        ${offerCard(copy, locale, offer.setup, "setup", false)}
          </div>
          <p class="office-callout">${icon("info")}<span>${escapeHtml(offer.volumeNote)}</span></p>
        </div>
      </section>

      <section class="office-section" id="scope" aria-labelledby="scope-heading">
        <div class="wrap">
          <p class="eyebrow">${escapeHtml(scope.eyebrow)}</p>
          <h2 id="scope-heading">${escapeHtml(scope.heading)}</h2>
          <p class="office-section-intro">${escapeHtml(scope.intro)}</p>
          <div class="office-roles">
            ${scope.columns
              .map(
                (column) => `<div class="office-role">
              <h3>${escapeHtml(column.title)}</h3>
              <ul>${column.items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
            </div>`
              )
              .join("\n            ")}
          </div>
          <p class="office-excluded"><strong>${escapeHtml(scope.excluded)}</strong></p>
        </div>
      </section>

      <section class="office-section office-wash" id="faq" aria-labelledby="faq-heading">
        <div class="wrap office-two-col">
          <div>
            <p class="eyebrow">${escapeHtml(faq.eyebrow)}</p>
            <h2 id="faq-heading">${escapeHtml(faq.heading)}</h2>
          </div>
          <div class="office-faq">
            ${faq.items
              .map(
                (item, index) => `<div class="office-faq-item">
              <h3 id="faq-${index + 1}">${escapeHtml(item.question)}</h3>
              <p>${rich(item.answer)}</p>
            </div>`
              )
              .join("\n            ")}
          </div>
        </div>
      </section>

`;
}

// The film describes nationwide service and uses the preview inquiry address.
const monthlyOfficeVideoUrl =
  "https://jmxgoeb1bbebchsc.public.blob.vercel-storage.com/corely-office/corely-office-vi-short-v1.mp4";

function monthlyOfficeVideo() {
  return `<figure class="office-video" data-office-video>
    <figcaption class="office-video-caption" id="office-video-caption">Câu chuyện của chị Mai · 1:34</figcaption>
    <div class="office-video-actions" hidden>
      <button type="button" class="btn" data-video-play>Phát video</button>
      <button type="button" class="btn" data-video-sound hidden>Bật tiếng</button>
    </div>
    <video aria-labelledby="office-video-caption" width="1080" height="1920" muted playsinline
      preload="none" poster="/office/corely-office-mai.jpg" data-src="${monthlyOfficeVideoUrl}"></video>
    <a class="office-text-link" data-video-fallback href="${monthlyOfficeVideoUrl}">Mở video</a>
  </figure>`;
}

function monthlySections(locale: OfficeLocale, copy: OfficePageCopy, monthly: MonthlyOfficeCopy) {
  const { example, how, offer, faq, contact } = monthly;
  const { cash, card, expense, checked, documents } = officeService.monthlyExample;
  const amount = (value: number) => officeAmount(locale, value);
  const values = [`+${amount(cash)}`, `−${amount(expense)}`, amount(cash - expense), amount(card)];
  const germanSummary = `${checked} von ${documents} Belegen wurden geprüft. Der Beleg für den Einkauf über ${officeAmount("de", expense)} fehlt noch. Entwurf, noch nicht freigegeben oder versandt.`;

  return `<section class="office-hero" aria-labelledby="office-heading">
    <div class="wrap office-hero-inner${locale === "vi" ? " office-hero-with-video" : ""}">
      ${locale === "vi" ? '<div class="office-hero-content">' : ""}
      <p class="eyebrow"><span class="dot" aria-hidden="true"></span>${escapeHtml(monthly.eyebrow)}</p>
      <h1 id="office-heading">${escapeHtml(monthly.heading)} <span class="office-hero-price">${escapeHtml(monthly.price)}</span></h1>
      <p class="office-lead">${escapeHtml(monthly.lead)}</p>
      <div class="office-actions">
        ${whatsappLink(copy, locale, contact.whatsapp, "hero", "btn btn-whatsapp", "monthly")}
        ${mailLink(copy, locale, "monthly", "btn btn-outline", contact.email, "hero")}
      </div>
      <div class="office-hero-addresses">
        ${whatsappLink(copy, locale, officeService.whatsapp.display, "hero", "office-address", "monthly")}
        ${mailLink(copy, locale, "monthly", "office-address", copy.contactEmail, "hero")}
      </div>
      <p class="office-note">${escapeHtml(contact.warning)}</p>
      ${
        locale === "vi"
          ? `</div>
      ${monthlyOfficeVideo()}
      <div class="office-hero-terms">`
          : ""
      }
      <p class="office-terms"><strong>${escapeHtml(monthly.priceNote)}</strong> ${escapeHtml(monthly.terms)}</p>
      <p class="office-note" id="who">${escapeHtml(monthly.location)}</p>
      <a class="office-text-link" href="#example">${escapeHtml(monthly.exampleLink)} ${icon("arrow")}</a>
      ${locale === "vi" ? "</div>" : ""}
    </div>
  </section>

  <div class="wrap office-consent"></div>

  <section class="office-section office-wash" id="how" aria-labelledby="how-heading">
    <div class="wrap">
      <p class="eyebrow">${escapeHtml(how.eyebrow)}</p>
      <h2 id="how-heading">${escapeHtml(how.heading)}</h2>
      ${stepsList(how.steps)}
      <p class="office-section-intro">${escapeHtml(monthly.documentChannel)}</p>
    </div>
  </section>

  <section class="office-section" id="example" aria-labelledby="example-heading" tabindex="-1">
    <div class="wrap office-reading-width">
      <h2 id="example-heading">${escapeHtml(example.heading)}</h2>
      <figure class="office-example" aria-labelledby="example-label">
        <figcaption id="example-label"><strong>${escapeHtml(example.label)}</strong></figcaption>
        <div class="office-conversation">
          <div class="office-excerpt">
            <p class="office-excerpt-label">${escapeHtml(example.owner)}</p>
            <blockquote lang="vi"><p>${escapeHtml(monthlyConversation.owner)}</p></blockquote>
          </div>
          <div class="office-excerpt">
            <p class="office-excerpt-label">${escapeHtml(example.reply)}</p>
            <blockquote lang="vi"><p>${escapeHtml(monthlyConversation.reply)}</p></blockquote>
          </div>
        </div>
        ${example.ownerExplanation ? `<p>${escapeHtml(example.ownerExplanation)}</p>` : ""}
        <table class="office-amounts">
          <caption>${escapeHtml(example.table)}</caption>
          <tbody>${example.amounts
            .map(
              (label, index) =>
                `<tr${index === 2 ? ' class="office-cash-increase"' : ""}><th scope="row">${escapeHtml(label)}</th><td>${escapeHtml(values[index])}</td></tr>`
            )
            .join("")}</tbody>
        </table>
        <p class="office-callout">${icon("info")}<span>${escapeHtml(example.missing)}</span></p>
      </figure>
      <div class="office-handover">
        <h3>${escapeHtml(example.handover)}</h3>
        <ul>${example.snapshot.map((entry) => `<li>${escapeHtml(entry)}</li>`).join("")}</ul>
        <p class="office-terms">${escapeHtml(how.note)}</p>
        <details>
          <summary>${escapeHtml(example.german)}</summary>
          <blockquote lang="de"><p>${escapeHtml(germanSummary)}</p></blockquote>
        </details>
        <details class="office-status">
          <summary>${escapeHtml(example.details)}</summary>
          ${handoverStatuses(example.statuses)}
        </details>
      </div>
    </div>
  </section>

  <section class="office-section office-wash" id="offer" aria-labelledby="offer-heading">
    <div class="wrap office-reading-width">
      <h2 id="offer-heading">${escapeHtml(offer.heading)}</h2>
      <article class="office-offer featured" aria-labelledby="offer-monthly">
        <h3 class="office-price" id="offer-monthly">${escapeHtml(monthly.price.charAt(0).toUpperCase() + monthly.price.slice(1))}</h3>
        <p>${escapeHtml(offer.intro)}</p>
        <ul class="office-checks">${offer.items.map((item) => `<li>${icon("check")}<span>${escapeHtml(item)}</span></li>`).join("")}</ul>
        <p class="office-terms" id="scope"><strong>${escapeHtml(monthly.priceNote)}</strong> ${escapeHtml(monthly.terms)}</p>
        <div>
          <h3>${escapeHtml(offer.moreQuestion)}</h3>
          <p>${escapeHtml(offer.moreAnswer)}</p>
          <h3>${escapeHtml(offer.quoteQuestion)}</h3>
          <p>${escapeHtml(offer.quoteAnswer)}</p>
        </div>
        <div class="office-actions">
          ${whatsappLink(copy, locale, offer.whatsapp, "offer-monthly", "btn btn-whatsapp", "monthly")}
          ${mailLink(copy, locale, "monthly", "btn btn-outline", contact.email, "offer-monthly")}
        </div>
      </article>
      <article class="office-setup">
        <h3>${escapeHtml(offer.setup)}</h3>
        ${mailLink(copy, locale, "setup", "office-text-link", offer.setupQuote, "offer-setup")}
      </article>
    </div>
  </section>

  <section class="office-section" id="faq" aria-labelledby="faq-heading">
    <div class="wrap office-reading-width">
      <h2 id="faq-heading">${escapeHtml(faq.heading)}</h2>
      <div class="office-faq">
        ${faq.items
          .map(
            (item) => `<details class="office-faq-item">
          <summary>${escapeHtml(item.question)}</summary>
          <p>${rich(item.answer)}</p>
        </details>`
          )
          .join("")}
      </div>
    </div>
  </section>`;
}

function body(locale: OfficeLocale, copy: OfficePageCopy, monthly?: MonthlyOfficeCopy) {
  const { contact, footer } = copy;
  const interest = monthly ? "monthly" : "unsure";
  const email = escapeHtml(copy.contactEmail);
  return `<a class="skip-link" href="#main">${escapeHtml(copy.chrome.skipLink)}</a>
    <header class="office-header">
      <div class="wrap office-header-inner">
        <a class="brand" href="/" aria-label="${escapeHtml(copy.chrome.homeLabel)}"
          ><span class="brand-mark" aria-hidden="true"></span
          ><span class="wordmark">Corely</span></a
        >
        <nav class="office-languages" aria-label="${escapeHtml(copy.chrome.languageNav)}">${languageLinks(locale)}</nav>
      </div>
    </header>
    <main id="main" tabindex="-1">
      ${monthly ? monthlySections(locale, copy, monthly) : pilotSections(locale, copy)}
      <section class="office-section" id="contact" aria-labelledby="contact-heading" tabindex="-1">
        <div class="wrap">
          <div class="office-contact">
            ${monthly ? "" : `<p class="eyebrow">${escapeHtml(contact.eyebrow)}</p>`}
            <h2 id="contact-heading">${escapeHtml(contact.heading)}</h2>
            ${
              monthly
                ? `<blockquote><p>${escapeHtml(monthly.contact.inquiry.message)}</p></blockquote>`
                : `<p>${escapeHtml(contact.intro)}</p>`
            }
            <p class="office-warning" role="note">${icon("info")}<strong>${escapeHtml(contact.warning)}</strong></p>
            <div class="office-contact-actions">
              ${mailLink(copy, locale, interest, "btn btn-primary", contact.emailButton, "contact")}
              ${whatsappLink(copy, locale, contact.whatsappButton, "contact-whatsapp", "btn btn-whatsapp", interest)}
            </div>
            <p class="office-copy">
              <span>${escapeHtml(contact.whatsappLabel)}</span>
              ${whatsappLink(copy, locale, officeService.whatsapp.display, "contact-number", "office-address", interest)}
            </p>
            <p class="office-copy">
              <span>${escapeHtml(contact.copyLabel)}</span>
              ${monthly ? mailLink(copy, locale, interest, "office-address", copy.contactEmail, "contact-address") : `<a class="office-address" href="mailto:${email}" data-office-track="office_email_click" data-office-placement="contact-address" data-office-offer="unsure" data-office-locale="${locale}">${email}</a>`}
              <button class="office-copy-button" type="button" data-copy-email="${email}" data-copied="${escapeHtml(contact.copied)}" data-copy-failed="${escapeHtml(contact.copyFailed)}" hidden>${icon("copy")}${escapeHtml(contact.copyButton)}</button>
            </p>
            <p class="office-copy-status" role="status" aria-live="polite"></p>
            ${
              monthly
                ? mailLink(
                    copy,
                    locale,
                    "unsure",
                    "office-text-link",
                    monthly.contact.call,
                    "contact"
                  )
                : ""
            }
            <p class="office-small">${escapeHtml(contact.noBooking)}</p>
            <p class="office-small">${rich(contact.privacy)}</p>
            <p class="office-small">${escapeHtml(contact.whatsappNote)}</p>
          </div>
        </div>
      </section>
    </main>
    <footer class="office-footer">
      <div class="wrap office-footer-inner">
        <div>
          <a class="brand" href="/"
            ><span class="brand-mark" aria-hidden="true"></span
            ><span class="wordmark">Corely</span></a
          >
          <p>${escapeHtml(footer.about)}</p>
        </div>
        <div class="office-footer-links">
          <a href="/">${escapeHtml(footer.home)}</a>
          ${locale === "vi" ? '<a href="/vi/so-tay">Sổ tay chủ tiệm tại Đức</a>' : ""}
          <a href="/privacy">${escapeHtml(footer.privacy)}</a>
          <a href="/terms">${escapeHtml(footer.terms)}</a>
          <span data-analytics-settings></span>
          ${monthly ? mailLink(copy, locale, interest, "office-footer-email", copy.contactEmail, "footer") : `<a href="mailto:${email}" data-office-track="office_email_click" data-office-placement="footer" data-office-offer="unsure" data-office-locale="${locale}">${email}</a>`}
          ${whatsappLink(copy, locale, `WhatsApp ${officeService.whatsapp.display}`, "footer", undefined, interest)}
          <p class="office-languages office-footer-languages">${languageLinks(locale)}</p>
          ${footer.legalLanguageNote ? `<p class="office-small">${escapeHtml(footer.legalLanguageNote)}</p>` : ""}
        </div>
      </div>
    </footer>
    <script type="module" src="/src/modules/office/office.ts"></script>`;
}

/** Renders the complete, indexable HTML document for one Office locale. */
export function renderOfficePage(locale: OfficeLocale, preview = false) {
  const pilot = officeCopy[locale];
  const monthly = preview ? officeMonthlyCopy[locale] : undefined;
  const copy: OfficePageCopy = monthly
    ? {
        ...pilot,
        contactEmail: officeService.previewContactEmail,
        meta: monthly.meta,
        hero: { ...pilot.hero, lead: monthly.lead },
        contact: {
          ...pilot.contact,
          heading: monthly.contact.heading,
          warning: monthly.contact.warning,
          emailButton: monthly.contact.email,
          whatsappButton: monthly.contact.whatsapp,
          monthlyInquiry: monthly.contact.inquiry,
          setupInquiry: monthly.contact.setupInquiry,
        },
        footer: { ...pilot.footer, about: monthly.footer },
      }
    : { ...pilot, contactEmail: officeService.contactEmail };
  return `<!doctype html>
<html lang="${locale}">
  <head>
    ${head(locale, copy, preview)}
  </head>
  <body data-office-locale="${locale}"${preview ? ' class="office-monthly-preview"' : ""}>
    ${body(locale, copy, monthly)}
  </body>
</html>
`;
}
