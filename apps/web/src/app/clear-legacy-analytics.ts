const legacyKey = /^ph_phc_/;

/** Remove the identifiers stored by the generic PostHog provider that #867 removed. */
export function clearLegacyAnalytics() {
  try {
    const parentDomain = window.location.hostname.split(".").slice(-2).join(".");
    for (const cookie of document.cookie.split("; ")) {
      const name = cookie.split("=")[0];
      if (legacyKey.test(name)) {
        const expired = `${name}=; Max-Age=0; Path=/`;
        document.cookie = expired;
        document.cookie = `${expired}; Domain=${parentDomain}`;
      }
    }
    for (const storage of [localStorage, sessionStorage]) {
      for (const key of Object.keys(storage)) {
        if (legacyKey.test(key)) {
          storage.removeItem(key);
        }
      }
    }
  } catch {
    // Restricted storage must not block the app.
  }
}
