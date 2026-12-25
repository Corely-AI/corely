type AccountAction = "signin" | "signup";

/** "Create account" opens the form directly. "Sign in" uses the single app entry. */
export function accountUrl(
  action: AccountAction,
  src: string,
  lang = document.documentElement.lang
) {
  const path = action === "signup" ? "auth/signup" : "";
  return `https://app.corely.one/${path}?${new URLSearchParams({ src, lang })}`;
}

// The first-party signup counters accept coarse stages only, without placement.
export function trackAccountClick(
  link: Pick<HTMLAnchorElement, "href" | "dataset">,
  target: EventTarget
) {
  const src = new URL(link.href).searchParams.get("src");
  const name = link.dataset.account === "signup" ? "signup_click" : "signin_click";
  target.dispatchEvent(new CustomEvent(name, { detail: { src } }));
}
