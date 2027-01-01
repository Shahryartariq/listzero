import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Mission Control is a page of its own, built next to the API and not into dist: the API sends it, and only to its owner
// (server/manager.ts). So no visitor downloads any of it, and the app's service worker never sees it.
export default defineConfig({
  root: "src/manager",
  base: "/manager/",
  publicDir: false,
  plugins: [react()],
  build: {
    outDir: "../../api/_manager",
    emptyOutDir: true,
    // Everything is loaded from files, as the Content-Security-Policy asks.
    assetsInlineLimit: 0,
    // Three.js is one large file, downloaded once, by one person.
    chunkSizeWarningLimit: 900,
    modulePreload: { polyfill: false },
    rolldownOptions: {
      input: { login: "src/manager/login.html", manager: "src/manager/manager.html" },
      output: {
        // The sign-in page is open to anyone, and server/manager.ts knows its files by this name.
        entryFileNames: "assets/[name]-[hash].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
        // What signing in needs is also used for a yes on the private page. It is only library code, and a visitor must get it.
        codeSplitting: { groups: [{ name: "login-kit", test: /node_modules[\\/](@?better-auth|@better-fetch|@simplewebauthn|nanostores)[\\/]/ }] },
      },
    },
  },
});
