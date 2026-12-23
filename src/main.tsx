import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { About, App } from "./App";
import { keepPlaceOnArrival } from "./state/useTopOfPage";
import "./styles/themes.css";
import "./styles/app.css";

const root = document.getElementById("root")!;
const start = () =>
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );

// The front page and "How it works" arrive with their text in the HTML (scripts/pages.mjs). The app draws
// the same page over it, rather than adopting it: dates, saved tasks and sign-in differ per visitor.
if (root.hasChildNodes()) keepPlaceOnArrival();
if (root.hasChildNodes() && window.location.pathname === "/about") About.preload().then(start, start);
else start();

// Once the first screen is up and the browser is idle, fetch the parts that load on demand,
// so opening them later is instant and works offline even before the service worker has cached them.
const warm = () => {
  const parts = [
    () => import("./components/TaskSheet"),
    () => import("./components/layouts/BoardColumns"),
    () => import("./components/layouts/CalendarLayout"),
    () => import("./components/layouts/TableLayout"),
    () => import("./views/Board"),
    () => import("./views/Done"),
    () => import("./views/Focus"),
    () => import("./views/Search"),
    () => import("./views/Settings"),
    () => import("./views/About"),
    () => import("./shared/ShareDialog"),
  ];
  // Best effort: a part that cannot be fetched now is fetched when it is opened.
  for (const part of parts) part().catch(() => undefined);
};
if ("requestIdleCallback" in window) window.requestIdleCallback(warm, { timeout: 5000 });
else setTimeout(warm, 2500);

// The service worker makes the app work offline. Registering after load keeps it out of the first paint.
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js", { scope: "/" });
  });
}
