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
