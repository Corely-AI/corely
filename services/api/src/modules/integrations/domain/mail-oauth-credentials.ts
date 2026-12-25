import {
  mailOAuthAccountAddress,
  type IntegrationKind,
  type MailOAuthProvider,
} from "@corely/contracts";

/**
 * Tokens of a mail account connected by OAuth, stored encrypted as the connection secret.
 * The JSON keeps `accessToken` at the top level so older readers still find it.
 */
export interface MailOAuthTokens {
  type: "oauth2";
  /**
   * The sign-in these tokens belong to; equals the connection's `oauthCredentialId`. Only tokens
   * whose ID matches are ever refreshed, whatever a hand-entered secret looks like.
   */
  credentialId: string;
  accessToken: string;
  refreshToken: string;
  /** ISO time the access token expires. */
  expiresAt: string;
  scopes: string[];
}

export interface MailOAuthTokenGrant {
  accessToken: string;
  /** Null when the provider kept the previous refresh token. */
  refreshToken: string | null;
  expiresInSeconds: number;
  scopes: string[];
}

/** Refresh this long before the provider's stated expiry to absorb clock skew and latency. */
export const ACCESS_TOKEN_REFRESH_MARGIN_MS = 2 * 60_000;
/** Assumed lifetime when a provider omits `expires_in`. */
const DEFAULT_ACCESS_TOKEN_SECONDS = 3600;

const GRAPH = "https://graph.microsoft.com/";

export const MAIL_OAUTH_SCOPES: Record<
  MailOAuthProvider,
  { request: readonly string[]; required: readonly string[] }
> = {
  // Send only: Google's review of the OAuth app did not accept `gmail.readonly` (#873).
  google_gmail: {
    request: ["openid", "email", "https://www.googleapis.com/auth/gmail.send"],
    required: ["https://www.googleapis.com/auth/gmail.send"],
  },
  microsoft_graph_mail: {
    request: [
      "openid",
      "email",
      "offline_access",
      `${GRAPH}User.Read`,
      `${GRAPH}Mail.Send`,
      `${GRAPH}Mail.Read`,
    ],
    required: [`${GRAPH}Mail.Send`, `${GRAPH}Mail.Read`],
  },
};

/**
 * Whether Corely may read the mailbox behind a connection. A Gmail account connected by signing in
 * only sends, even if it granted read access before `gmail.readonly` was dropped. An access token
 * entered by hand comes from the tenant's own Google app and keeps its access.
 */
export function mailConnectionReadsInbox(
  kind: IntegrationKind,
  config: Record<string, unknown>
): boolean {
  if (kind === "google_gmail") {
    return mailOAuthAccountAddress(config) === null;
  }
  return kind === "microsoft_graph_mail";
}

function normalizeScope(provider: MailOAuthProvider, scope: string): string {
  const value = scope.trim();
  if (provider === "microsoft_graph_mail") {
    // Microsoft may report Graph scopes with or without the resource prefix, in any case.
    const short = value.toLowerCase().startsWith(GRAPH) ? value.slice(GRAPH.length) : value;
    return short.toLowerCase();
  }
  return value;
}

export function parseScopes(value: unknown): string[] {
  return typeof value === "string" ? value.split(/\s+/).filter((scope) => scope.length > 0) : [];
}

/** Required mail scopes the user did not grant (consent screens let users untick scopes). */
export function missingMailScopes(provider: MailOAuthProvider, granted: readonly string[]) {
  const have = new Set(granted.map((scope) => normalizeScope(provider, scope)));
  return MAIL_OAUTH_SCOPES[provider].required.filter(
    (scope) => !have.has(normalizeScope(provider, scope))
  );
}

export function tokensFromGrant(
  grant: MailOAuthTokenGrant,
  now: Date,
  credentialId: string,
  previousRefreshToken?: string
): MailOAuthTokens {
  const refreshToken = grant.refreshToken ?? previousRefreshToken;
  if (!refreshToken) {
    throw new Error("The provider returned no refresh token");
  }
  const seconds =
    Number.isFinite(grant.expiresInSeconds) && grant.expiresInSeconds > 0
      ? grant.expiresInSeconds
      : DEFAULT_ACCESS_TOKEN_SECONDS;
  return {
    type: "oauth2",
    credentialId,
    accessToken: grant.accessToken,
    refreshToken,
    expiresAt: new Date(now.getTime() + seconds * 1000).toISOString(),
    scopes: [...grant.scopes],
  };
}

export function serializeMailOAuthTokens(tokens: MailOAuthTokens): string {
  return JSON.stringify(tokens);
}

/**
 * Reads tokens written by the sign-in flow. Returns null for other secrets, such as an access
 * token entered by hand, which are used as they are and never refreshed. The caller must also
 * check `credentialId` against the connection (see `MailOAuthTokenService`).
 */
export function parseStoredMailOAuthTokens(secret: string | null): MailOAuthTokens | null {
  if (!secret) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(secret);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") {
    return null;
  }
  const value = parsed as Record<string, unknown>;
  if (
    value.type !== "oauth2" ||
    typeof value.credentialId !== "string" ||
    !value.credentialId ||
    typeof value.accessToken !== "string" ||
    typeof value.refreshToken !== "string" ||
    typeof value.expiresAt !== "string" ||
    !value.refreshToken ||
    Number.isNaN(Date.parse(value.expiresAt))
  ) {
    return null;
  }
  return {
    type: "oauth2",
    credentialId: value.credentialId,
    accessToken: value.accessToken,
    refreshToken: value.refreshToken,
    expiresAt: value.expiresAt,
    scopes: Array.isArray(value.scopes)
      ? value.scopes.filter((scope): scope is string => typeof scope === "string")
      : [],
  };
}

export function accessTokenIsFresh(tokens: MailOAuthTokens, now: Date): boolean {
  return Date.parse(tokens.expiresAt) - ACCESS_TOKEN_REFRESH_MARGIN_MS > now.getTime();
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeAccountAddress(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const address = value.trim().toLowerCase();
  return EMAIL.test(address) && address.length <= 320 ? address : null;
}
