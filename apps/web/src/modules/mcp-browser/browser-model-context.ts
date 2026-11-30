export type BrowserTool<Result> = {
  name: string;
  title: string;
  description: string;
  inputSchema: object;
  annotations: {
    readOnlyHint: boolean;
    untrustedContentHint: boolean;
    consequentialHint?: boolean;
  };
  execute(input: unknown, options?: { signal: AbortSignal }): Promise<Result>;
};

export type BrowserModelContext<Result = unknown> = {
  registerTool(tool: BrowserTool<Result>, options: { signal: AbortSignal }): Promise<void> | void;
};

export function getBrowserModelContext<Result = unknown>():
  | BrowserModelContext<Result>
  | undefined {
  const context = (document as Document & { modelContext?: BrowserModelContext<Result> })
    .modelContext;
  return typeof context?.registerTool === "function" ? context : undefined;
}
