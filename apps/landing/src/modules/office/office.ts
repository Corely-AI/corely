import { mountAnalyticsPreferences } from "@/shared/lib/analytics-preferences";
import { observeOfficeView, trackOfficeEvent } from "@/shared/lib/landing-analytics";
import { mountOfficeVideo } from "./office-video";

// Enhance the static page with video playback, copying and measurement.
const officeVideo = document.querySelector<HTMLElement>("[data-office-video]");
if (officeVideo) {
  mountOfficeVideo(officeVideo);
}
const locale = document.body.dataset.officeLocale ?? "en";

const consentContainer = document.querySelector<HTMLElement>(".office-consent");
const updatePreferenceCopy = mountAnalyticsPreferences({
  container: consentContainer ?? undefined,
});
if (updatePreferenceCopy && locale !== "en") {
  void import("../home/home-language")
    .then(({ loadHomeCopy }) => loadHomeCopy(locale))
    .then(updatePreferenceCopy)
    .catch(() => undefined);
}
const officePage = document.querySelector<HTMLElement>("main");
if (officePage) {
  observeOfficeView(officePage, "office_detail_view", () => ({ locale, placement: "page" }));
}

document.addEventListener("click", (event) => {
  const trigger =
    event.target instanceof Element ? event.target.closest("[data-office-track]") : null;
  if (!(trigger instanceof HTMLElement)) {
    return;
  }
  const name = trigger.dataset.officeTrack;
  if (
    name === "office_contact_start" ||
    name === "office_email_click" ||
    name === "office_whatsapp_click"
  ) {
    trackOfficeEvent(name, {
      locale,
      placement: trigger.dataset.officePlacement,
      offer: trigger.dataset.officeOffer,
    });
  }
});

const copyButton = document.querySelector<HTMLButtonElement>("[data-copy-email]");
const copyStatus = document.querySelector<HTMLElement>(".office-copy-status");
if (copyButton && copyStatus && navigator.clipboard) {
  copyButton.hidden = false;
  copyButton.addEventListener("click", () => {
    copyStatus.textContent = "";
    navigator.clipboard.writeText(copyButton.dataset.copyEmail ?? "").then(
      () => {
        copyStatus.textContent = copyButton.dataset.copied ?? "";
      },
      () => {
        copyStatus.textContent = copyButton.dataset.copyFailed ?? "";
      }
    );
  });
}
