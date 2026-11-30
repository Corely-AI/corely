import { useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InvoiceTimeCommand } from "@corely/contracts";
import { useOptionalAuth } from "@corely/web-shared/lib/auth-provider";
import { useInvoiceKeys, useInvoiceRuntime, useInvoicesApi } from "../invoice-runtime";

function useTimeKeys() {
  const runtime = useInvoiceRuntime();
  const auth = useOptionalAuth();
  return useInvoiceKeys(
    `invoice-time:${runtime?.scope.userId ?? auth?.user?.userId ?? "anonymous"}`
  );
}

async function pendingEntryKey(fingerprint: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(fingerprint));
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0"));
  return `corely:invoice-time:add-entry:${hash.join("")}`;
}

export function useInvoiceTime(month?: string) {
  const api = useInvoicesApi();
  const keys = useTimeKeys();
  return useQuery({
    queryKey: keys.list({ month }),
    queryFn: () => api.getInvoiceTime(month),
    retry: false,
  });
}

export function useInvoiceTimeCommand() {
  const api = useInvoicesApi();
  const keys = useTimeKeys();
  const invoiceKeys = useInvoiceKeys();
  const queryClient = useQueryClient();
  const request = useRef<{ fingerprint: string; id: string } | null>(null);
  return useMutation({
    mutationFn: async (command: InvoiceTimeCommand) => {
      const fingerprint = JSON.stringify([keys.all(), command]);
      if (command.kind === "add-entry") {
        // Keep only the operation identity so a lost response can be retried after reload.
        const storageKey = await pendingEntryKey(fingerprint);
        const storage = window.sessionStorage;
        const id = storage.getItem(storageKey) ?? crypto.randomUUID();
        storage.setItem(storageKey, id);
        const result = await api.runInvoiceTimeCommand(command, id);
        if (storage.getItem(storageKey) === id) {
          storage.removeItem(storageKey);
        }
        return result;
      }
      const id =
        request.current?.fingerprint === fingerprint ? request.current.id : crypto.randomUUID();
      request.current = { fingerprint, id };
      const result = await api.runInvoiceTimeCommand(command, id);
      request.current = null;
      return result;
    },
    onSettled: async (_, error, command) => {
      await queryClient.invalidateQueries({ queryKey: keys.all() });
      if (!error && command.kind === "create-draft") {
        await queryClient.invalidateQueries({ queryKey: invoiceKeys.all() });
      }
    },
  });
}
