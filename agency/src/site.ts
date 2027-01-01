/** Looks at the live site the way a visitor's browser does, and asks which version it is. No account, no data. */
export interface Look {
  /** The commit the site was built from. null if it doesn't say. */
  commit: string | null;
  /** What is wrong, one plain sentence each. */
  troubles: string[];
  seen: string[];
}

export interface Site {
  address: string;
  look(): Promise<Look>;
}

const PAGES: { path: string; name: string; has: RegExp }[] = [
  { path: "/", name: "The front page", has: /<div id="root"/ },
  { path: "/today", name: "Today", has: /<div id="root"/ },
  { path: "/api/config", name: "The API", has: /^\s*\{/ },
];

export function createSite(address: string, go: typeof fetch = fetch): Site {
  const get = (path: string) => go(`${address}${path}`, { headers: { "user-agent": "listzero-mission-control", "cache-control": "no-cache" }, redirect: "manual", signal: AbortSignal.timeout(15_000) });
  return {
    address,
    async look() {
      const look: Look = { commit: null, troubles: [], seen: [] };
      for (const { path, name, has } of PAGES) {
        const from = Date.now();
        try {
          const response = await get(path);
          const fine = response.status === 200 && has.test(await response.text());
          const line = `${name} (${path}) answered ${response.status} in ${Date.now() - from} ms`;
          look.seen.push(line);
          if (!fine) look.troubles.push(response.status === 200 ? `${name} came back without its content.` : `${name} answers ${response.status} instead of opening.`);
        } catch {
          look.seen.push(`${name} (${path}) didn't answer`);
          look.troubles.push(`${name} doesn't answer.`);
        }
      }
      try {
        const response = await get("/version.json");
        const { commit } = response.ok ? ((await response.json()) as { commit?: unknown }) : {};
        if (typeof commit === "string" && /^[0-9a-f]{40}$/.test(commit)) look.commit = commit;
      } catch {
        // An older version of the site doesn't have this file.
      }
      return look;
    },
  };
}
