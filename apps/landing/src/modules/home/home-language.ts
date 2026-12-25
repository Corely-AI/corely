import { officeService } from "../office";
import {
  corelyLocaleDetails,
  corelyLocales,
  type CorelyLocale,
} from "@corely/contracts/localization";
import {
  loadFocusedLocale,
  persistFocusedLocale,
} from "@corely/web-shared/session/focused-locale.ts";

type Catalog = Readonly<Record<string, string>>;
type CopyBinding = (catalog: Catalog) => void;

const catalogs = import.meta.glob<Catalog>("./locales/*.json", { import: "default" });
let activeCatalog: Catalog = {};

function translate(catalog: Catalog, source: string) {
  const key = source.trim().replace(/\s+/g, " ");
  if (!Object.prototype.hasOwnProperty.call(catalog, key)) {
    return source;
  }
  // Preserve whitespace between text and neighboring inline elements.
  return source.replace(/\S[\s\S]*\S|\S/, () => catalog[key]);
}

export function homeCopy(source: string) {
  return translate(activeCatalog, source);
}

export async function loadHomeCopy(locale: string) {
  const loadCatalog = catalogs[`./locales/${locale}.json`];
  const catalog = loadCatalog ? await loadCatalog() : {};
  return (source: string) => translate(catalog, source);
}

function collectCopy(root: HTMLElement): CopyBinding[] {
  const bindings: CopyBinding[] = [];
  const text = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.textContent?.trim() &&
      !node.parentElement?.closest(
        "svg, script, style, noscript, .home-language, .analytics-preferences, .analytics-settings"
      )
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT,
  });
  while (text.nextNode()) {
    const node = text.currentNode;
    const source = node.nodeValue ?? "";
    const officeSource = node.parentElement?.dataset.officeSource;
    bindings.push((catalog) => {
      node.nodeValue = officeSource
        ? translate(catalog, officeSource).replace(
            "{price}",
            String(officeService.monthlyStartingPrice)
          )
        : translate(catalog, source);
    });
  }
  for (const element of root.querySelectorAll("[aria-label], [placeholder]")) {
    if (element.closest(".home-language")) {
      continue;
    }
    for (const attribute of ["aria-label", "placeholder"]) {
      const source = element.getAttribute(attribute);
      if (source) {
        bindings.push((catalog) => element.setAttribute(attribute, translate(catalog, source)));
      }
    }
  }
  return bindings;
}

export function localizeHomeCopy(root: HTMLElement) {
  if (document.documentElement.lang !== "en") {
    for (const apply of collectCopy(root)) {
      apply(activeCatalog);
    }
  }
}

export function initializeHomeLanguage(select: HTMLSelectElement, onChange: () => void) {
  const label = select.closest("label");
  const code = label?.querySelector("span");
  if (!label || !code) {
    return;
  }

  const sourceTitle = document.title;
  const bindings = collectCopy(document.body);
  let activeLocale: CorelyLocale = "en";
  let request = 0;

  async function apply(locale: CorelyLocale, remember: boolean) {
    const currentRequest = ++request;
    const loadCatalog = catalogs[`./locales/${locale}.json`];
    if (locale !== "en" && !loadCatalog) {
      return;
    }

    let catalog: Catalog;
    try {
      catalog = loadCatalog ? await loadCatalog() : {};
    } catch {
      if (currentRequest === request) {
        select.value = activeLocale;
      }
      return;
    }
    if (currentRequest !== request) {
      return;
    }

    activeLocale = locale;
    activeCatalog = catalog;
    for (const update of bindings) {
      update(catalog);
    }
    document.title = homeCopy(sourceTitle);
    document.documentElement.lang = locale;
    select.value = locale;
    select.setAttribute("aria-label", corelyLocaleDetails[locale].label);
    code.textContent = locale.toUpperCase();
    onChange();
    if (remember) {
      persistFocusedLocale(locale);
    }
  }

  for (const locale of corelyLocales) {
    const option = new Option(corelyLocaleDetails[locale].name, locale);
    option.lang = locale;
    select.add(option);
  }
  select.addEventListener("change", () => {
    const locale = corelyLocales.find((entry) => entry === select.value);
    if (locale) {
      void apply(locale, true);
    }
  });
  label.hidden = false;
  void apply(loadFocusedLocale(), false);
}
