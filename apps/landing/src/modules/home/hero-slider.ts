import { homeCopy } from "./home-language";

/**
 * Rotates the homepage hero slides. The active tab's progress animation is the
 * timer: when it ends, the next slide shows. Hover and focus on a slide pause it in CSS,
 * choosing a slide stops autoplay, and reduced motion never starts it.
 * Returns a callback that re-translates the play/pause label.
 */
export function mountHeroSlider(): () => void {
  const root = document.getElementById("hero-slider");
  const nav = root?.querySelector<HTMLElement>(".hero-slider-nav");
  const toggle = root?.querySelector<HTMLButtonElement>(".hero-slider-pause");
  const slides = Array.from(root?.querySelectorAll<HTMLElement>(".hero-slide") ?? []);
  const tabs = Array.from(root?.querySelectorAll<HTMLButtonElement>(".hero-slider-tab") ?? []);
  if (!root || !nav || !toggle || slides.length < 2 || slides.length !== tabs.length) {
    return () => undefined;
  }

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let active = 0;
  let playing = !reducedMotion.matches;

  function restartProgress() {
    root.classList.remove("is-playing");
    if (playing) {
      // Reflow so the progress animation starts again from zero.
      void root.offsetWidth;
      root.classList.add("is-playing");
    }
  }

  function updateToggle() {
    toggle.hidden = reducedMotion.matches;
    toggle.setAttribute("aria-label", homeCopy(playing ? "Pause slideshow" : "Play slideshow"));
    toggle.querySelector("use")?.setAttribute("href", playing ? "#i-pause" : "#i-play");
  }

  function show(index: number) {
    active = (index + slides.length) % slides.length;
    slides.forEach((slide, position) => {
      const current = position === active;
      slide.classList.toggle("is-active", current);
      slide.inert = !current;
      if (current) {
        slide.removeAttribute("aria-hidden");
      } else {
        slide.setAttribute("aria-hidden", "true");
      }
    });
    tabs.forEach((tab, position) => tab.setAttribute("aria-current", String(position === active)));
    restartProgress();
  }

  function setPlaying(next: boolean) {
    playing = next && !reducedMotion.matches;
    updateToggle();
    restartProgress();
  }

  tabs.forEach((tab, position) =>
    tab.addEventListener("click", () => {
      setPlaying(false);
      show(position);
    })
  );
  toggle.addEventListener("click", () => setPlaying(!playing));
  root.addEventListener("animationend", (event) => {
    if (
      playing &&
      event.target instanceof Element &&
      event.target.closest(".hero-slider-tab") === tabs[active]
    ) {
      show(active + 1);
    }
  });
  reducedMotion.addEventListener("change", () => setPlaying(playing));

  nav.hidden = false;
  updateToggle();
  show(0);
  return updateToggle;
}
