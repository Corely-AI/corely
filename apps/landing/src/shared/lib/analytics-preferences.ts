import {
  analyticsAvailable,
  getAnalyticsChoice,
  onAnalyticsChoice,
  setAnalyticsChoice,
} from "./analytics-consent";
import "./analytics-preferences.css";

type Translator = (source: string) => string;

export const officeAnalyticsNoticeId = "office-analytics";

export function officeAnalyticsNoticeLocale(locale: string | null) {
  return locale === "de" || locale === "vi" ? locale : "en";
}

// The dock shows only while choosing. This button stays in the page footer to change the choice.
let settingsButton: HTMLButtonElement | undefined;

function getSettingsButton() {
  if (!settingsButton) {
    settingsButton = document.createElement("button");
    settingsButton.type = "button";
    settingsButton.className = "analytics-settings";
    settingsButton.setAttribute("aria-controls", "analytics-choices");
  }
  return settingsButton;
}

/** Client-rendered footers pass their slot once it exists. */
export function placeAnalyticsSettings(slot: Element | null) {
  if (slot && analyticsAvailable()) {
    slot.append(getSettingsButton());
  }
}

export function mountAnalyticsPreferences({
  promptBeforeChoice = true,
  container = document.body,
  settingsSlot = document.querySelector("[data-analytics-settings]"),
} = {}) {
  if (!analyticsAvailable()) {
    return;
  }

  const dock = document.createElement("aside");
  dock.className = "analytics-preferences";
  dock.lang = "en";
  dock.innerHTML = `
    <section id="analytics-choices" class="analytics-choices" aria-labelledby="analytics-title">
      <h2 id="analytics-title" tabindex="-1"></h2>
      <p><span class="analytics-explanation"></span> <a class="analytics-privacy"></a></p>
      <div class="analytics-actions">
        <button type="button" data-choice="declined"></button>
        <button type="button" data-choice="accepted"></button>
      </div>
    </section>
  `;
  const panel = dock.querySelector<HTMLElement>(".analytics-choices");
  const title = dock.querySelector<HTMLElement>("#analytics-title");
  const explanation = dock.querySelector<HTMLElement>(".analytics-explanation");
  const privacy = dock.querySelector<HTMLAnchorElement>(".analytics-privacy");
  const decline = dock.querySelector<HTMLButtonElement>('[data-choice="declined"]');
  const accept = dock.querySelector<HTMLButtonElement>('[data-choice="accepted"]');
  if (!panel || !title || !explanation || !privacy || !decline || !accept) {
    return;
  }
  container.append(dock);
  const settings = getSettingsButton();
  placeAnalyticsSettings(settingsSlot);
  let openedFromFooter = false;
  let translate: Translator = (source) => source;

  function setOpen(open: boolean) {
    settings.setAttribute("aria-expanded", String(open));
    dock.hidden = !open;
  }

  function close() {
    setOpen(false);
    // Leave the reader where they are after the first prompt.
    if (openedFromFooter) {
      openedFromFooter = false;
      settings.focus();
    }
  }

  function renderCopy() {
    settings.lang = dock.lang;
    settings.textContent = translate("Analytics preferences");
    title.textContent = translate("Optional analytics");
    explanation.textContent = translate(
      "With your permission, Corely uses PostHog EU to measure visits, link clicks and signup steps. You can use the site either way and change your choice anytime."
    );
    const noticeLocale = officeAnalyticsNoticeLocale(dock.lang);
    const query = noticeLocale === "en" ? "" : `?lang=${noticeLocale}`;
    privacy.href = `/privacy${query}#${officeAnalyticsNoticeId}`;
    privacy.textContent = translate("Privacy");
    decline.textContent = translate("Decline analytics");
    accept.textContent = translate("Allow analytics");
    const choice = getAnalyticsChoice();
    for (const button of [decline, accept]) {
      button.setAttribute("aria-pressed", String(button.dataset.choice === choice));
    }
  }

  settings.addEventListener("click", () => {
    openedFromFooter = true;
    // Open beside the footer even when the first prompt was placed inside the page.
    document.body.append(dock);
    setOpen(true);
    title.focus();
  });
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  });
  for (const button of [decline, accept]) {
    button.addEventListener("click", () => {
      setAnalyticsChoice(button === accept ? "accepted" : "declined");
      close();
    });
  }

  setOpen(promptBeforeChoice && !getAnalyticsChoice());
  renderCopy();
  onAnalyticsChoice(() => {
    if (!document.activeElement?.closest("#analytics-choices")) {
      setOpen(promptBeforeChoice && !getAnalyticsChoice());
    }
    renderCopy();
  });

  return (next: Translator, locale = document.documentElement.lang) => {
    translate = next;
    dock.lang = locale;
    renderCopy();
  };
}
