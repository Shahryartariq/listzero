import { useSyncExternalStore } from "react";

const never = () => () => undefined;

/**
 * False only while the build writes a page's text into its HTML (src/pages.tsx). For the few things
 * that are only right in a visitor's own browser: today's date, whether they are signed in.
 */
export function useInBrowser(): boolean {
  return useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
}
