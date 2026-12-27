import { useSyncExternalStore } from "react";

const subscribe = () => () => undefined;

/**
 * False while React takes over prerendered HTML, true afterwards and on every later page.
 * Content that depends on the visitor's URL or saved choices has to wait for it.
 */
export function useHydrated() {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false
  );
}
