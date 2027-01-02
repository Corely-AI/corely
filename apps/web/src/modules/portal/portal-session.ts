import { create } from "zustand";
import { persist } from "zustand/middleware";
import { portalApiRequest } from "./portal-api";

export interface PortalUser {
  userId: string;
  email: string;
  displayName: string;
  role: "GUARDIAN" | "STUDENT";
}

interface PortalSessionState {
  /**
   * The workspace this session was opened for. Every workspace portal shares one origin and one
   * refresh cookie, so a session must not be used on another workspace's address.
   */
  workspaceSlug: string | null;
  accessToken: string | null;
  user: PortalUser | null;
  login: (workspaceSlug: string, accessToken: string, user: PortalUser) => void;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

const signedOut = { workspaceSlug: null, accessToken: null, user: null };

export const usePortalSession = create<PortalSessionState>()(
  persist(
    (set, get) => ({
      ...signedOut,

      login: (workspaceSlug, accessToken, user) => set({ workspaceSlug, accessToken, user }),

      logout: async () => {
        const { workspaceSlug } = get();
        if (workspaceSlug) {
          try {
            await portalApiRequest(workspaceSlug, {
              url: "/portal/auth/logout",
              method: "POST",
              body: {},
            });
          } catch {
            // Best effort logout
          }
        }
        set(signedOut);
      },

      refreshSession: async () => {
        const { workspaceSlug } = get();
        if (!workspaceSlug) {
          return;
        }
        try {
          const { accessToken } = await portalApiRequest<{ accessToken: string }>(workspaceSlug, {
            url: "/portal/auth/refresh",
            method: "POST",
            body: {},
          });
          set({ accessToken });
        } catch {
          set(signedOut);
        }
      },
    }),
    {
      name: "portal-auth",
      // The access token is not persisted. It is refreshed through the HttpOnly cookie.
      partialize: ({ workspaceSlug, user }) => ({ workspaceSlug, user }),
    }
  )
);
