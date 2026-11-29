import { type PropsWithChildren, useEffect, useRef } from "react";
import { initializePostHog } from "./posthog-client";

export function PostHogProvider({ children }: PropsWithChildren) {
  const initialized = useRef(false);

  useEffect(() => {
    if (!initialized.current) {
      initializePostHog();
      initialized.current = true;
    }
  }, []);

  return <>{children}</>;
}
