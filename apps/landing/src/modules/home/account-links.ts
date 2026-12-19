export function accountUrl(src: string, lang = document.documentElement.lang) {
  return "https://app.corely.one/?" + new URLSearchParams({ src, lang });
}

// Keep placement local. The shared signup metric accepts coarse counters only.
export function trackAccountClick(
  link: Pick<HTMLAnchorElement, "href" | "dataset">,
  target: EventTarget
) {
  const src = new URL(link.href).searchParams.get("src");
  const name = link.dataset.account === "signup" ? "signup_click" : "signin_click";
  target.dispatchEvent(new CustomEvent(name, { detail: { src } }));
}
