/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync, statSync } from "node:fs";
import { VitePWA } from "vite-plugin-pwa";

// `npm run preview` serves with the same security headers as production (vercel.json),
// so the browser tests run under the real Content-Security-Policy.
const vercel = JSON.parse(readFileSync(new URL("./vercel.json", import.meta.url), "utf8")) as {
  rewrites: { source: string; destination: string }[];
  headers: { source: string; headers: { key: string; value: string }[] }[];
};
const securityHeaders = Object.fromEntries(
  (vercel.headers.find((h) => h.source === "/(.*)")?.headers ?? [])
    .filter((h) => h.key !== "Strict-Transport-Security")
    .map((h) => [h.key, h.value]),
);

// What vercel.json does for some addresses only: its headers (the admin pages' "don't index this") and
// which HTML file each address gets. The preview, and the browser tests, then see what production serves.
function hostingRules(): Plugin {
  const rules = vercel.headers
    .filter((h) => h.source !== "/(.*)")
    .map((h) => ({ match: new RegExp(`^${h.source}$`), headers: h.headers }));
  const pages = vercel.rewrites
    .filter((r) => r.destination.endsWith(".html"))
    .map((r) => ({ match: new RegExp(`^${r.source.replace(/:\w+/g, "[^/]+")}$`), file: r.destination }));
  const isFile = (path: string) => path === "/" || statSync(new URL(`./dist${path}`, import.meta.url), { throwIfNoEntry: false })?.isFile() === true;
  return {
    name: "listzero:hosting-rules",
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const [path = "/", query] = (req.url ?? "/").split("?");
        for (const rule of rules) {
          if (rule.match.test(path)) for (const h of rule.headers) res.setHeader(h.key, h.value);
        }
        if (!/^\/(api\/|manager(\/|$))/.test(path) && !isFile(path)) {
          const file = pages.find((p) => p.match.test(path))?.file ?? "/404.html";
          req.url = query === undefined ? file : `${file}?${query}`;
        }
        next();
      });
    },
  };
}

// The script that sets the saved look before the first paint is tiny, so the built page carries it
// inline instead of waiting on another request. The Content-Security-Policy allows exactly this
// script by its hash (vercel.json); src/lib/site.test.ts fails if the two drift apart.
const themeScript = readFileSync(new URL("./public/theme.js", import.meta.url), "utf8");
function inlineThemeScript(): Plugin {
  const tag = '<script src="/theme.js"></script>';
  return {
    name: "listzero:inline-theme-script",
    apply: "build",
    transformIndexHtml(html) {
      if (!html.includes(tag)) throw new Error("index.html no longer loads /theme.js the way the build expects");
      return html.replace(tag, () => `<script>${themeScript}</script>`);
    },
  };
}

// The app's own screens (Today, Inbox, sign-in…) get dist/app.html: the same app, marked "don't index
// this" and without the front page's canonical address, before any script runs. It is made during the
// build, not after it, so the service worker keeps it for opening the app offline.
function appShell(): Plugin {
  const canonical = /<link rel="canonical" href="[^"]*" \/>/;
  return {
    name: "listzero:app-shell",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      const page = bundle["index.html"];
      if (page?.type !== "asset") throw new Error("the build no longer makes index.html the way app.html expects");
      const html = String(page.source);
      if (!canonical.test(html)) throw new Error("index.html no longer has the canonical link app.html replaces");
      this.emitFile({
        type: "asset",
        fileName: "app.html",
        source: html.replace(canonical, '<meta name="robots" content="noindex, follow" />'),
      });
    },
  };
}

const apiProxy = { target: "http://localhost:8787", changeOrigin: false };

export default defineConfig({
  // The API runs beside the site in development and in the browser tests (`npm run api`), and both
  // servers forward /api to it, so the browser sees one site, as it does in production.
  // With the API not running, /api fails and the app simply has no accounts.
  // /manager is served by the API too, because every request for it is checked there.
  server: { proxy: { "/api": apiProxy, "^/manager(/|$)": apiProxy } },
  preview: { headers: securityHeaders, proxy: { "/api": apiProxy, "^/manager(/|$)": apiProxy } },
  plugins: [
    react(),
    inlineThemeScript(),
    appShell(),
    hostingRules(),
    VitePWA({
      registerType: "autoUpdate",
      // Registered from src/main.tsx after the page has loaded, so it is not render-blocking.
      injectRegister: false,
      // og.png is only for link previews on other sites, so it is not kept offline.
      includeAssets: ["favicon.svg", "apple-touch-icon.png"],
      manifest: {
        id: "/",
        name: "Listzero",
        short_name: "Listzero",
        lang: "en",
        dir: "ltr",
        categories: ["productivity", "utilities"],
        description:
          "A free to-do list for busy minds. Capture fast, see one day at a time, get today to zero.",
        start_url: "/today",
        scope: "/",
        display: "standalone",
        orientation: "any",
        shortcuts: [
          { name: "Add a task", short_name: "Add", url: "/inbox?add" },
          { name: "Today", url: "/today" },
          { name: "Inbox", url: "/inbox" },
          { name: "Upcoming", url: "/upcoming" },
          { name: "Focus", short_name: "Focus", url: "/focus" },
        ],
        // "Share to Listzero" from other apps, once installed: becomes a task in the Inbox (views/ShareTarget).
        share_target: {
          action: "/share",
          method: "GET",
          params: { title: "title", text: "text", url: "url" },
        },
        background_color: "#f1f2ec",
        theme_color: "#f1f2ec",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icon-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,woff2}"],
        // A new version takes over as soon as it is installed, instead of waiting for every tab to close.
        // (The plugin only turns these on by itself when it also injects the registration script.)
        skipWaiting: true,
        clientsClaim: true,
        // The admin panel is for one person: everyone else's phone doesn't keep its code.
        globIgnores: ["**/og.png", "**/*-latin-ext-*.woff2", "**/theme.js", "**/google*.html", "**/Admin-*.js"],
        navigateFallback: "/app.html",
        // Reminders: push and notification clicks (public/sw-push.js).
        importScripts: ["/sw-push.js"],
        // Real files (robots.txt, sitemap.xml, llms.txt, .well-known/…) are not app screens.
        // Nor is the API: signing in with Google comes back through /api/auth/callback as a page load.
        navigateFallbackDenylist: [/^\/[^/]+\.[a-z0-9]+$/i, /^\/\.well-known\//, /^\/api\//, /^\/manager(\/|$)/],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}", "server/**/*.test.ts", "agency/**/*.test.ts"],
    // This one needs the Agent SDK, which only the runner installs (agency/package.json).
    exclude: ["**/node_modules/**", "agency/src/claude.test.ts"],
    setupFiles: ["src/test-setup.ts"],
  },
});
