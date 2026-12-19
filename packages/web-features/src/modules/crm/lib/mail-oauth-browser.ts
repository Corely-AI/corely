import type { MailOAuthProvider } from "@corely/contracts";

/**
 * Binds a Gmail / Microsoft 365 sign-in to this browser tab. Before leaving for the consent page,
 * the tab keeps a random value in sessionStorage and sends only its SHA-256 to the start route.
 * The complete route then requires the value itself, so a consent link opened in another browser
 * (or by another person) cannot finish the sign-in. sessionStorage survives the trip to the
 * provider and back in the same tab and is never sent anywhere by the browser.
 */
const storageKey = (kind: MailOAuthProvider) => `corely.mailOAuth.browserProof.${kind}`;

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Creates and keeps the proof for a new sign-in; returns the binding to send to the start route. */
export async function createMailOAuthBrowserBinding(kind: MailOAuthProvider): Promise<string> {
  const proof = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  sessionStorage.setItem(storageKey(kind), proof);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(proof));
  return base64Url(new Uint8Array(digest));
}

/** Returns the proof kept for this provider's sign-in and forgets it (each proof is used once). */
export function takeMailOAuthBrowserProof(kind: MailOAuthProvider): string | null {
  const proof = sessionStorage.getItem(storageKey(kind));
  sessionStorage.removeItem(storageKey(kind));
  return proof;
}
