import { mountAnalyticsPreferences } from "@/shared/lib/analytics-preferences";
import { currentVisit, observeView, trackLandingEvent } from "@/shared/lib/landing-analytics";
import { visitFragment } from "@corely/web-shared/lib/signup-funnel.ts";
import { countSignup } from "@corely/web-shared/lib/signup-metrics.ts";
import { accountUrl, trackAccountClick } from "./account-links";
import { officeService } from "../office";
import { appDetails, growth, workflows } from "./home-content";
import { homeCopy, initializeHomeLanguage, localizeHomeCopy } from "./home-language";
import { mountHeroSlider } from "./hero-slider";

function requireElement<T extends HTMLElement>(id: string, type: { new (): T }) {
  const element = document.getElementById(id);
  if (!(element instanceof type)) {
    throw new Error(`Missing landing page element: ${id}`);
  }
  return element;
}

function icon(name: string, size = "") {
  return `<svg class="icon ${size}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

function appSymbol(appId: string) {
  return `<span class="app-symbol" data-app-icon="${appId}" aria-hidden="true"></span>`;
}

const contentDialog = requireElement("content-dialog", HTMLDialogElement);
const contentBody = requireElement("content-body", HTMLDivElement);
const briefDialog = requireElement("brief-dialog", HTMLDialogElement);
const briefStatus = requireElement("brief-status", HTMLDivElement);
let activeDialog: HTMLDialogElement | null = null;
let returnFocus: HTMLElement | null = null;

function openDialog(dialog: HTMLDialogElement, trigger: HTMLElement) {
  if (activeDialog?.open) {
    activeDialog.close();
  } else {
    returnFocus = trigger;
  }
  activeDialog = dialog;
  dialog.showModal();
  document.body.classList.add("modal-open");
}

for (const dialog of [contentDialog, briefDialog]) {
  dialog.querySelector(".dialog-close")?.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) {
      return;
    }
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    if (
      event.clientX < left ||
      event.clientX > right ||
      event.clientY < top ||
      event.clientY > bottom
    ) {
      dialog.close();
    }
  });
  dialog.addEventListener("close", () => {
    if (activeDialog !== dialog || dialog.open) {
      return;
    }
    activeDialog = null;
    document.body.classList.remove("modal-open");
    if (document.activeElement === document.body || dialog.contains(document.activeElement)) {
      returnFocus?.focus();
    }
    returnFocus = null;
  });
}

function showContent(markup: string, trigger: HTMLElement) {
  // Dialog markup is built from the page's static preview copy.
  contentBody.innerHTML = markup;
  localizeHomeCopy(contentBody);
  openDialog(contentDialog, trigger);
}

const repository = "https://github.com/Corely-AI/corely";
countSignup("landing", "landing_view");
function handleAccountLink(event: MouseEvent) {
  if (!(event.target instanceof Element)) {
    return;
  }
  const link = event.target.closest<HTMLAnchorElement>("a[data-account]");
  if (link) {
    trackAccountClick(link, window);
    if (link.dataset.account === "signup") {
      countSignup("landing", "signup_click");
      trackLandingEvent("signup_cta_click", {
        locale: document.documentElement.lang,
        placement: new URL(link.href).searchParams.get("src") ?? undefined,
      });
      const visit = currentVisit();
      if (visit) {
        link.hash = visitFragment(visit);
        // Only this navigation carries the visit. A copied or later link must not.
        setTimeout(() => {
          link.hash = "";
        });
      }
    }
  }
}
document.addEventListener("click", handleAccountLink);
// Opening a link in a new tab with the middle button fires auxclick instead of click.
document.addEventListener("auxclick", (event) => {
  if (event.button === 1) {
    handleAccountLink(event);
  }
});

const previewNote =
  "These workflows are illustrative. Confirm the capabilities you need before planning a rollout.";

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-app]")) {
  button.addEventListener("click", () => {
    const appId = button.dataset.app ?? "";
    const app = appDetails[appId];
    if (!app) {
      return;
    }
    const isBooking = appId === "booking";
    const signup = isBooking
      ? `<a data-account="signup" class="btn btn-primary" href="${accountUrl("signup", "coach")}">Create account ${icon("arrow", "small")}</a>`
      : "";
    showContent(
      `${appSymbol(appId)}
      <h2 id="content-title">${app.name}</h2>
      <p>${app.lead}</p>
      <ul>${app.items.map((item) => `<li>${item}</li>`).join("")}</ul>
      <h3>An example connection</h3>
      <p>${app.workflow}</p>
      <p class="callout">${previewNote}</p>
      <div class="dialog-actions${isBooking ? " booking-actions" : ""}">
        ${signup}
        <a class="btn ${isBooking ? "btn-outline" : "btn-primary"}" href="${repository}" target="_blank" rel="noopener noreferrer">Explore the source ${icon("external", "small")}</a>
        <button class="btn btn-outline" type="button" data-contact>Plan your setup ${icon("arrow", "small")}</button>
      </div>`,
      button
    );
    if (isBooking) {
      countSignup("landing", "offer_view");
    }
  });
}

const filters = document.querySelectorAll<HTMLButtonElement>("[data-filter]");
const cards = document.querySelectorAll<HTMLElement>(".app-card");
const filterStatus = requireElement("filter-status", HTMLElement);
function updateFilterStatus() {
  const visibleCount = [...cards].filter((card) => !card.hidden).length;
  const count = new Intl.NumberFormat(document.documentElement.lang).format(visibleCount);
  filterStatus.textContent = homeCopy("Visible app previews ({count})").replace("{count}", count);
}
for (const button of filters) {
  button.addEventListener("click", () => {
    for (const filter of filters) {
      filter.setAttribute("aria-pressed", String(filter === button));
    }
    for (const card of cards) {
      card.hidden =
        button.dataset.filter !== "all" && card.dataset.category !== button.dataset.filter;
    }
    updateFilterStatus();
  });
}

function wireTabs(key: "flow" | "growth", render: (value: string) => void) {
  const tabs = [...document.querySelectorAll<HTMLButtonElement>(`[data-${key}]`)];
  const panel = requireElement(`${key}-panel`, HTMLElement);

  function select(tab: HTMLButtonElement) {
    for (const item of tabs) {
      item.setAttribute("aria-selected", String(item === tab));
      item.tabIndex = item === tab ? 0 : -1;
    }
    panel.setAttribute("aria-labelledby", tab.id);
    render(tab.dataset[key] ?? "");
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => select(tab));
    tab.addEventListener("keydown", (event) => {
      const adjacent = {
        ArrowLeft: (index - 1 + tabs.length) % tabs.length,
        ArrowUp: (index - 1 + tabs.length) % tabs.length,
        ArrowRight: (index + 1) % tabs.length,
        ArrowDown: (index + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      };
      if (!Object.prototype.hasOwnProperty.call(adjacent, event.key)) {
        return;
      }
      const nextTab = tabs[adjacent[event.key as keyof typeof adjacent]];
      event.preventDefault();
      select(nextTab);
      nextTab.focus();
    });
  });

  return () => {
    const selected = tabs.find((tab) => tab.getAttribute("aria-selected") === "true");
    if (selected) {
      render(selected.dataset[key] ?? "");
    }
  };
}

const flowLabel = requireElement("flow-label", HTMLElement);
const flowSteps = requireElement("flow-steps", HTMLElement);
const renderWorkflow = wireTabs("flow", (key) => {
  const workflow = workflows[key];
  if (!workflow) {
    return;
  }
  flowLabel.textContent = homeCopy(workflow.label);
  flowSteps.innerHTML = workflow.steps
    .map(([symbol, title, description], index) => {
      const connector = index > 0 ? '<div class="flow-connector" aria-hidden="true"></div>' : "";
      const lastStep = index === workflow.steps.length - 1 ? "last" : "";
      const mark =
        symbol === "sparkles"
          ? `<span class="flow-action-icon">${icon(symbol)}</span>`
          : appSymbol(symbol);
      return `${connector}<div class="flow-step ${lastStep}">
        <span class="flow-step-num">0${index + 1}</span>
        ${mark}
        <div><h3>${title}</h3><p>${description}</p></div>
      </div>`;
    })
    .join("");
  localizeHomeCopy(flowSteps);
});

const growthPanel = requireElement("growth-panel", HTMLElement);
const renderGrowth = wireTabs("growth", (key) => {
  const preview = growth[key];
  if (!preview) {
    return;
  }
  growthPanel.innerHTML = `<h3>${preview.title}</h3><ul class="growth-list">${preview.items
    .map((item) => `<li>${icon("check")}<span>${item}</span></li>`)
    .join("")}</ul>
    <a class="btn btn-primary" data-account="signup" href="${accountUrl("signup", "team_size")}">Create account</a>`;
  localizeHomeCopy(growthPanel);
});

const menuButton = requireElement("menu-toggle", HTMLButtonElement);
const mobileNav = requireElement("mobile-nav", HTMLElement);

function setMenuOpen(open: boolean) {
  menuButton.setAttribute("aria-expanded", String(open));
  menuButton.setAttribute("aria-label", homeCopy(open ? "Close navigation" : "Open navigation"));
  mobileNav.hidden = !open;
}

menuButton.addEventListener("click", () => setMenuOpen(mobileNav.hidden));
for (const link of mobileNav.querySelectorAll("a")) {
  link.addEventListener("click", () => {
    const section = document.getElementById(link.hash.slice(1));
    setMenuOpen(false);
    section?.setAttribute("tabindex", "-1");
    section?.focus({ preventScroll: true });
  });
}
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !mobileNav.hidden) {
    setMenuOpen(false);
    menuButton.focus();
  }
});
window.matchMedia("(max-width: 800px)").addEventListener("change", (event) => {
  if (!event.matches) {
    setMenuOpen(false);
  }
});

const draftButton = requireElement("review-draft", HTMLButtonElement);
draftButton.addEventListener("click", () => {
  showContent(
    `<p class="eyebrow">Interactive concept · sample data</p>
    <h2 id="content-title">Review an invoice draft</h2>
    <p>AI can prepare the next step for you to review before sending.</p>
    <div class="demo-invoice">
      <div class="demo-invoice-top"><strong>Invoice draft</strong><span class="demo-badge">Not sent</span></div>
      <dl><dt>Customer</dt><dd>North Studio · sample</dd>
        <dt>Description</dt><dd>Project discovery</dd>
        <dt>Amount</dt><dd>To be reviewed</dd>
        <dt>Next step</dt><dd>Human review</dd></dl>
    </div>
    <p class="callout">This example uses sample data.</p>
    <div class="dialog-actions"><button class="btn btn-primary" type="button" data-contact>Discuss this workflow ${icon("arrow", "small")}</button></div>`,
    draftButton
  );
});

document.addEventListener("click", (event) => {
  const trigger = event.target instanceof Element ? event.target.closest("[data-contact]") : null;
  if (!(trigger instanceof HTMLButtonElement)) {
    return;
  }
  const fromMenu = mobileNav.contains(trigger);
  if (fromMenu) {
    setMenuOpen(false);
    menuButton.focus();
  }
  briefStatus.hidden = true;
  openDialog(briefDialog, fromMenu ? menuButton : trigger);
});

const briefForm = requireElement("brief-form", HTMLFormElement);
const workflowInput = requireElement("workflow", HTMLTextAreaElement);
workflowInput.addEventListener("input", () => workflowInput.setCustomValidity(""));

briefForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const workflow = workflowInput.value.trim();
  if (workflow.length < workflowInput.minLength) {
    workflowInput.setCustomValidity(
      homeCopy("Enter at least {count} characters about your workflow.").replace(
        "{count}",
        String(workflowInput.minLength)
      )
    );
    workflowInput.reportValidity();
    return;
  }

  const data = new FormData(briefForm);
  const organization = String(data.get("organization") ?? "").trim();
  const text = [
    homeCopy("CORELY — WORKFLOW BRIEF"),
    "",
    `${homeCopy("Organization:")} ${organization || homeCopy("Not provided")}`,
    `${homeCopy("Team size:")} ${data.get("size")}`,
    `${homeCopy("Deployment preference:")} ${data.get("deployment")}`,
    "",
    homeCopy("Workflow to improve:"),
    workflow,
    "",
    homeCopy("Use this brief as the starting point for a scoped implementation discussion."),
    "",
  ].join("\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "corely-workflow-brief.txt";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  briefStatus.hidden = false;
  briefStatus.textContent = homeCopy("Your workflow brief was downloaded.");
  briefStatus.focus();
});

// Corely Office has Vietnamese and German pages; other languages use the English page.
const officeLinks = document.querySelectorAll<HTMLAnchorElement>("[data-office-link]");
function updateOfficeLinks() {
  const lang = document.documentElement.lang;
  const target = lang === "vi" || lang === "de" ? lang : "en";
  for (const link of officeLinks) {
    link.setAttribute("href", officeService.paths[target]);
    link.hreflang = target;
  }
}
for (const link of officeLinks) {
  link.addEventListener("click", () =>
    trackLandingEvent("office_promo_click", {
      locale: document.documentElement.lang,
      placement: link.dataset.officeLink,
    })
  );
}

const updatePreferenceCopy = mountAnalyticsPreferences();
const officeSlideLink = document.querySelector<HTMLElement>('[data-office-link="hero"]');
let watchingViews = false;
const updateHeroSlider = mountHeroSlider();
initializeHomeLanguage(requireElement("home-language", HTMLSelectElement), () => {
  setMenuOpen(!mobileNav.hidden);
  updateFilterStatus();
  renderWorkflow();
  renderGrowth();
  updateOfficeLinks();
  updateHeroSlider();
  for (const link of document.querySelectorAll<HTMLAnchorElement>("a[data-account]")) {
    const src = new URL(link.href).searchParams.get("src");
    if (src) {
      link.href = accountUrl(link.dataset.account === "signup" ? "signup" : "signin", src);
    }
  }
  updatePreferenceCopy?.(homeCopy);
  if (!watchingViews) {
    watchingViews = true;
    observeView(document.body, "homepage_view", () => ({ locale: document.documentElement.lang }));
    if (officeSlideLink) {
      observeView(
        officeSlideLink,
        "office_promo_view",
        () => ({ locale: document.documentElement.lang, placement: "hero" }),
        officeSlideLink.closest<HTMLElement>(".hero-slide") ?? undefined
      );
    }
  }
});
