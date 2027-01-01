// Runs after `vite build`, which makes two HTML files: index.html for the front page, and app.html for
// the app's own screens (see appShell in vite.config.ts). This writes the other files a site needs:
//   dist/index.html        now with the front page's text in it, for readers that run no scripts
//   dist/about/index.html  the same app, with "How it works" in the head and its text in the page
//   dist/404.html          app.html with its own title, served by the host with a real 404 status
//   dist/sitemap.xml       with the date each page last changed
//   dist/version.json      which commit the site was built from, so a deployment that didn't happen can be noticed
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import react from "@vitejs/plugin-react";
import { build } from "vite";

const dist = new URL("../dist/", import.meta.url);
const home = readFileSync(new URL("index.html", dist), "utf8");
const app = readFileSync(new URL("app.html", dist), "utf8");
const SITE = "https://listzero.vercel.app";

/**
 * When the words on each page last changed, for the sitemap. Change the date when you change the page:
 * search engines stop trusting dates that move without the page changing. (Git can't tell us here: the
 * host builds from a shallow copy of the history.)
 */
const CHANGED = {
  "/": "2026-12-23", // src/views/Landing.tsx, index.html
  "/about": "2026-12-25", // src/views/About.tsx
};

/** Replaces exactly one match, and fails the build if the page no longer has it. */
function swap(html, pattern, replacement, what) {
  const matches = html.match(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`));
  if (!matches || matches.length !== 1) throw new Error(`pages.mjs: expected one ${what}, found ${matches?.length ?? 0}`);
  return html.replace(pattern, replacement);
}

function withHead(html, { title, description, url }) {
  let out = html;
  out = swap(out, /<title>[^<]*<\/title>/, `<title>${title}</title>`, "<title>");
  out = swap(out, /(<meta\s+name="description"\s+content=")[^"]*(")/, `$1${description}$2`, "description");
  out = swap(out, /(<meta property="og:title" content=")[^"]*(")/, `$1${title}$2`, "og:title");
  out = swap(out, /(<meta\s+property="og:description"\s+content=")[^"]*(")/, `$1${description}$2`, "og:description");
  out = swap(out, /(<meta name="twitter:title" content=")[^"]*(")/, `$1${title}$2`, "twitter:title");
  out = swap(out, /(<meta\s+name="twitter:description"\s+content=")[^"]*(")/, `$1${description}$2`, "twitter:description");
  out = swap(out, /(<meta property="og:url" content=")[^"]*(")/, `$1${url}$2`, "og:url");
  return out;
}

// --- the public pages' text
const root = fileURLToPath(new URL("../", import.meta.url));
const made = fileURLToPath(new URL("../node_modules/.tmp/pages/", import.meta.url));
await build({
  root,
  configFile: false,
  publicDir: false,
  logLevel: "warn",
  plugins: [react()],
  build: { ssr: "src/pages.tsx", outDir: made, emptyOutDir: true },
});
const { accountsFrom, renderPage } = await import(pathToFileURL(`${made}pages.js`).href);
const accounts = accountsFrom(process.env);

/** Puts a page's text where the app will draw it, with what this build knows about accounts. */
async function withText(html, path) {
  const text = await renderPage(path, accounts);
  // The Content-Security-Policy would block these, so the page would look or act differently until the app starts.
  if (/\sstyle="|<script|<template/.test(text)) throw new Error(`pages.mjs: ${path} has inline styles or scripts in its text`);
  for (const [, file] of text.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g)) {
    if (!existsSync(new URL(file, dist))) throw new Error(`pages.mjs: ${path} shows ${file}, which this build did not make`);
  }
  const known = JSON.stringify(accounts).replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  return swap(html, /<div id="root"><\/div>/, () => `<div id="root" data-accounts="${known}">${text}</div>`, "empty #root");
}

writeFileSync(new URL("index.html", dist), await withText(home, "/"));

// --- /about
const about = swap(
  withHead(home, {
    title: "How Listzero works: a to-do list for busy minds",
    description:
      "What quick add understands, how Today counts down to zero, and how steps, Focus, reminders and shared lists work. Plus shortcuts, your data and privacy.",
    url: `${SITE}/about`,
  }),
  /(<link rel="canonical" href=")[^"]*(")/,
  `$1${SITE}/about$2`,
  "canonical",
);
mkdirSync(new URL("about/", dist), { recursive: true });
writeFileSync(new URL("about/index.html", dist), await withText(about, "/about"));

// --- 404
const missing = swap(app, /<title>[^<]*<\/title>/, "<title>Page not found | Listzero</title>", "<title>");
writeFileSync(new URL("404.html", dist), missing);

// --- sitemap
writeFileSync(
  new URL("sitemap.xml", dist),
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${Object.entries(CHANGED)
  .map(([path, day]) => `  <url><loc>${SITE}${path}</loc><lastmod>${day}</lastmod></url>`)
  .join("\n")}
</urlset>
`,
);

// --- version (the repository is public, so this says nothing new)
writeFileSync(new URL("version.json", dist), `${JSON.stringify({ commit: process.env.VERCEL_GIT_COMMIT_SHA ?? null })}\n`);

console.log(`pages: index.html, about/index.html (accounts ${accounts.accounts ? "on" : "off"}), 404.html, sitemap.xml, version.json`);
