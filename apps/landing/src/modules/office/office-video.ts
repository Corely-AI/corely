export function mountOfficeVideo(container: HTMLElement) {
  const video = container.querySelector("video");
  const actions = container.querySelector<HTMLElement>(".office-video-actions");
  const play = container.querySelector<HTMLButtonElement>("[data-video-play]");
  const sound = container.querySelector<HTMLButtonElement>("[data-video-sound]");
  const fallback = container.querySelector<HTMLAnchorElement>("[data-video-fallback]");
  const source = video?.dataset.src;
  if (!video || !actions || !play || !sound || !fallback || !source) {
    return;
  }

  let attempted = false;
  let visible = false;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;

  const updatePlayback = () => {
    play.textContent = video.ended ? "Xem lại" : video.paused ? "Phát video" : "Tạm dừng";
  };

  const updateSound = () => {
    sound.textContent = video.muted ? "Bật tiếng" : "Tắt tiếng";
  };

  const startPlayback = () => {
    attempted = true;
    if (!video.hasAttribute("src")) {
      video.src = source;
      video.controls = true;
    } else if (video.error) {
      video.load();
    }
    void video.play().catch(() => {
      updatePlayback();
    });
    sound.hidden = false;
  };

  actions.hidden = false;
  fallback.hidden = true;
  play.addEventListener("click", () => {
    if (video.paused) {
      startPlayback();
    } else {
      video.pause();
    }
  });
  sound.addEventListener("click", () => {
    video.muted = !video.muted;
  });

  for (const event of ["play", "playing", "pause", "ended"]) {
    video.addEventListener(event, updatePlayback);
  }
  video.addEventListener("volumechange", updateSound);
  video.addEventListener("error", () => {
    fallback.hidden = false;
    sound.hidden = true;
  });

  const maybeAutoplay = () => {
    if (attempted || !visible || document.hidden || reducedMotion.matches || connection?.saveData) {
      return;
    }
    video.muted = true;
    startPlayback();
  };

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      video.pause();
    } else {
      maybeAutoplay();
    }
  });

  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(
      ([entry]) => {
        visible =
          entry.intersectionRatio >= 0.7 &&
          entry.boundingClientRect.bottom <= entry.intersectionRect.bottom + 1;
        if (entry.intersectionRatio === 0 && !video.seeking && !document.fullscreenElement) {
          video.pause();
        }
        maybeAutoplay();
      },
      { threshold: [0, 0.7, 0.85, 0.95, 1] }
    );
    observer.observe(video);
  }
}
