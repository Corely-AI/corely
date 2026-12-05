import { CLOCKIFY_API_BASE_URLS, type ClockifyUser } from "@corely/contracts";
import {
  ClockifyRequestError,
  type ClockifyClientPort,
  type ClockifyCredentials,
  type ClockifyEntriesPage,
} from "../../application/ports/clockify-client.port";
import type { SourceEntry } from "../../domain/source-import";
import { mapClockifyEntry, mapClockifyUser } from "./clockify-mapping";

export type FetchLike = (
  url: string,
  init: { method: "GET"; headers: Record<string, string>; signal?: AbortSignal }
) => Promise<{
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}>;

export interface ClockifyHttpOptions {
  fetch?: FetchLike;
  pageSize?: number;
  maxPages?: number;
  timeoutMs?: number;
}

/**
 * Read-only Clockify v1 client. Only GET requests are issued. The API key is sent in the
 * `X-Api-Key` header and never logged or included in errors. Hosts come from an allow-list.
 */
export class ClockifyHttpClient implements ClockifyClientPort {
  private readonly fetchImpl: FetchLike;
  private readonly pageSize: number;
  private readonly maxPages: number;
  private readonly timeoutMs: number;

  constructor(options: ClockifyHttpOptions = {}) {
    this.fetchImpl = options.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.pageSize = options.pageSize ?? 200;
    this.maxPages = options.maxPages ?? 100;
    this.timeoutMs = options.timeoutMs ?? 20000;
  }

  async listUsers(credentials: ClockifyCredentials): Promise<ClockifyUser[]> {
    const users: ClockifyUser[] = [];
    await this.paged(credentials, `/v1/workspaces/${this.ws(credentials)}/users`, {}, (item) => {
      const user = mapClockifyUser(item);
      if (user) {
        users.push(user);
      }
    });
    return users;
  }

  async listEntries(
    credentials: ClockifyCredentials,
    userId: string,
    window: { from: string; to: string }
  ): Promise<ClockifyEntriesPage> {
    const entries: SourceEntry[] = [];
    let unsupported = 0;
    const path = `/v1/workspaces/${this.ws(credentials)}/user/${encodeURIComponent(userId)}/time-entries`;
    await this.paged(credentials, path, { start: window.from, end: window.to }, (item) => {
      const entry = mapClockifyEntry(item);
      if (entry && entry.userId === userId) {
        entries.push(entry);
      } else {
        unsupported += 1;
      }
    });
    return { entries, unsupported };
  }

  private ws(credentials: ClockifyCredentials) {
    if (!/^[A-Za-z0-9]{1,64}$/.test(credentials.clockifyWorkspaceId)) {
      throw new ClockifyRequestError("invalid_response", null);
    }
    return credentials.clockifyWorkspaceId;
  }

  private async paged(
    credentials: ClockifyCredentials,
    path: string,
    query: Record<string, string>,
    visit: (item: unknown) => void
  ): Promise<void> {
    const base = CLOCKIFY_API_BASE_URLS[credentials.region];
    if (!base) {
      throw new ClockifyRequestError("invalid_response", null);
    }
    for (let page = 1; page <= this.maxPages; page += 1) {
      const params = new URLSearchParams({
        ...query,
        page: String(page),
        "page-size": String(this.pageSize),
      });
      let response: Awaited<ReturnType<FetchLike>>;
      try {
        response = await this.fetchImpl(`${base}${path}?${params}`, {
          method: "GET",
          headers: { "X-Api-Key": credentials.apiKey, Accept: "application/json" },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch {
        throw new ClockifyRequestError("unavailable", null);
      }
      if (response.status === 401 || response.status === 403) {
        throw new ClockifyRequestError("auth", response.status);
      }
      if (response.status === 429) {
        throw new ClockifyRequestError("rate_limited", 429);
      }
      if (response.status >= 500) {
        throw new ClockifyRequestError("unavailable", response.status);
      }
      if (!response.ok) {
        throw new ClockifyRequestError("invalid_response", response.status);
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new ClockifyRequestError("invalid_response", response.status);
      }
      if (!Array.isArray(body)) {
        throw new ClockifyRequestError("invalid_response", response.status);
      }
      body.forEach(visit);
      const lastPage = response.headers.get("Last-Page");
      if (lastPage?.toLowerCase() === "true" || body.length < this.pageSize) {
        return;
      }
    }
    // More pages than allowed: refuse to treat a truncated read as complete.
    throw new ClockifyRequestError("invalid_response", null);
  }
}
