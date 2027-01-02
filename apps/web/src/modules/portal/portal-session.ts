import { create } from "zustand";
import { z } from "zod";
import {
  PortalSessionRefreshSchema,
  PortalVerifiedSessionSchema,
  type PortalSessionBinding,
  type PortalVerifiedSession,
} from "@corely/contracts";
import { portalApiRequest } from "./portal-api";

export const PORTAL_SESSION_STORAGE_KEY = "portal-auth";

const StoredPortalSessionSchema = PortalVerifiedSessionSchema.omit({ accessToken: true }).extend({
  workspaceSlug: z.string().min(1),
});

type StoredPortalSession = z.infer<typeof StoredPortalSessionSchema>;

interface PortalSessionState {
  session: StoredPortalSession | null;
  accessToken: string | null;
  login: (workspaceSlug: string, verified: PortalVerifiedSession) => void;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
  syncStorage: () => void;
}

function readStoredSession(): StoredPortalSession | null {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(PORTAL_SESSION_STORAGE_KEY) ?? "null");
    const session = StoredPortalSessionSchema.safeParse(stored);
    return session.success ? session.data : null;
  } catch {
    return null;
  }
}

function storeSession(session: StoredPortalSession | null) {
  try {
    if (session) {
      localStorage.setItem(PORTAL_SESSION_STORAGE_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(PORTAL_SESSION_STORAGE_KEY);
    }
  } catch {
    // The current tab can still use its in-memory session if storage is unavailable.
  }
}

function sessionRequest(session: StoredPortalSession, action: "refresh" | "logout") {
  const body: PortalSessionBinding = { sessionId: session.sessionId, userId: session.user.userId };
  return portalApiRequest(session.workspaceSlug, {
    url: `/portal/auth/${action}`,
    method: "POST",
    body,
  });
}

const signedOut = { session: null, accessToken: null };

export const usePortalSession = create<PortalSessionState>((set, get) => {
  const clearSession = (session: StoredPortalSession) => {
    if (get().session?.sessionId === session.sessionId) {
      set(signedOut);
    }
    if (readStoredSession()?.sessionId === session.sessionId) {
      storeSession(null);
    }
  };

  return {
    session: readStoredSession(),
    accessToken: null,

    login: (workspaceSlug, { sessionId, accessToken, user }) => {
      const previousSession = readStoredSession() ?? get().session;
      const session = { workspaceSlug, sessionId, user };
      storeSession(session);
      set({ session, accessToken });
      if (previousSession && previousSession.sessionId !== sessionId) {
        void sessionRequest(previousSession, "logout").catch(() => undefined);
      }
    },

    logout: async () => {
      const { session } = get();
      if (session) {
        clearSession(session);
        await sessionRequest(session, "logout").catch(() => undefined);
      }
    },

    refreshSession: async () => {
      const { session } = get();
      if (!session) {
        return;
      }
      try {
        const response = PortalSessionRefreshSchema.parse(await sessionRequest(session, "refresh"));
        if (response.sessionId !== session.sessionId) {
          clearSession(session);
          return;
        }
        if (get().session?.sessionId === session.sessionId) {
          set({ accessToken: response.accessToken });
        }
      } catch {
        clearSession(session);
      }
    },

    syncStorage: () => {
      const { session } = get();
      if (session && session.sessionId !== readStoredSession()?.sessionId) {
        set(signedOut);
      }
    },
  };
});
