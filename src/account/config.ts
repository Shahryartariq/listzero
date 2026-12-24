/**
 * Whether this copy of Listzero offers accounts at all, asked once from the server.
 *
 * Accounts are optional twice over: a copy with no database (or no server at all) has none, and
 * the whole account code is only downloaded when this says it is worth it. The last answer is
 * remembered, so a returning visitor sees their account entry at once, and offline too.
 */
import { useSyncExternalStore } from "react";

export interface AccountConfig {
  accounts: boolean;
  google: boolean;
  /** New accounts must confirm their email before signing in. */
  emailVerification: boolean;
  /** Password reset by email is available. */
  email: boolean;
  /** The server's public key for reminders sent to a closed app (Web Push), when it sends them. */
  push: string | null;
  /** Where people can write for help, when this copy has such an address. */
  support: string | null;
}

const OFF: AccountConfig = { accounts: false, google: false, emailVerification: false, email: false, push: null, support: null };
const KEY = "listzero:accounts";

function read(raw: unknown): AccountConfig | null {
  if (typeof raw !== "object" || raw === null) return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.accounts !== "boolean") return null;
  return {
    accounts: v.accounts,
    google: v.google === true,
    emailVerification: v.emailVerification === true,
    email: v.email === true,
    push: typeof v.push === "string" && /^[A-Za-z0-9_-]{40,200}$/.test(v.push) ? v.push : null,
    support: typeof v.support === "string" && /^[^\s@?&]+@[^\s@?&]+$/.test(v.support) ? v.support : null,
  };
}

function remembered(): AccountConfig | null {
  try {
    return read(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return null;
  }
}

/** What the build knew, written into a page that arrives with its text (scripts/pages.mjs). */
function onPage(): AccountConfig | null {
  try {
    return read(JSON.parse(document.getElementById("root")?.dataset.accounts ?? "null"));
  } catch {
    return null;
  }
}

/** null until the first answer (or a remembered one, or the page's own) is in. */
let current: AccountConfig | null = typeof document === "undefined" ? null : (remembered() ?? onPage());

/** For the build only: the answer to use while a page's text is made (src/pages.tsx). */
export function assumeAccounts(config: AccountConfig) {
  current = config;
}

let asked = false;
const listeners = new Set<() => void>();

function set(next: AccountConfig) {
  current = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* remembered for this visit only */
  }
  for (const listener of listeners) listener();
}

async function ask() {
  try {
    const response = await fetch("/api/config", { headers: { accept: "application/json" } });
    // A static host answers /api/config with a page or a 404: that is a copy without accounts.
    const body = response.ok && response.headers.get("content-type")?.includes("json") ? read(await response.json()) : null;
    set(body ?? OFF);
  } catch {
    // Offline: keep what was remembered, or assume there are none for now.
    if (current === null) set(OFF);
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!asked) {
    asked = true;
    void ask();
  }
  return () => listeners.delete(listener);
}

export function useAccountConfig(): AccountConfig | null {
  return useSyncExternalStore(subscribe, () => current, () => current);
}
