import { createElement, lazy, useState, type ComponentType } from "react";

const RELOADED_AT = "listzero:reloaded-at";

/**
 * A screen that is downloaded when first needed.
 *
 * After a new version goes live, a tab still running the old one can ask for a file that no longer
 * exists. Reloading once gets the new version, which is what the visitor wanted anyway. If the
 * download still fails after that (offline before anything was cached, say), the error is passed on
 * to the screen's error boundary.
 */
export function lazyView<Props>(load: () => Promise<ComponentType<Props>>) {
  return lazy(() =>
    load().then(
      (component) => ({ default: component }),
      (error: unknown) => {
        try {
          const last = Number(sessionStorage.getItem(RELOADED_AT) ?? 0);
          if (Date.now() - last > 30_000 && navigator.onLine) {
            sessionStorage.setItem(RELOADED_AT, String(Date.now()));
            window.location.reload();
            // Never settles: the page is about to be replaced.
            return new Promise<{ default: ComponentType<Props> }>(() => undefined);
          }
        } catch {
          /* no session storage: fall through to the error */
        }
        throw error;
      },
    ),
  );
}

/**
 * A lazyView that can also be fetched ahead with `preload()`. Once that is done it shows at once, with
 * no empty moment first, so a page that arrived with its text keeps it while the app starts.
 */
export function preloadableView<Props extends object>(load: () => Promise<ComponentType<Props>>) {
  let ready: ComponentType<Props> | null = null;
  const Lazy = lazyView(load) as unknown as ComponentType<Props>;
  function View(props: Props) {
    // Decided once: changing the component later would restart the page.
    const [Now] = useState(() => ready ?? Lazy);
    return createElement(Now, props);
  }
  View.preload = async () => {
    ready = await load();
  };
  return View;
}
