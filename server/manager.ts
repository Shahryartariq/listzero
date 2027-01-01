/**
 * Mission Control, at /manager: one private page for one person. Every page, file, request and live update is checked
 * here, on the server, before anything is sent.
 *
 *   GET  /manager/login            the only part anyone may see
 *   GET  /manager, /manager/*      the page and its files
 *   GET  /api/manager/state        everything the page shows
 *   GET  /api/manager/stream       the same, sent again whenever it changes
 *   GET  /api/manager/task?id=     one task with its problem, evidence and runs
 *   GET  /api/manager/evidence?id= one picture or text
 *   GET  /api/manager/events       the log, page by page
 *   GET  /api/manager/problems     every problem and its fix
 *   GET  /api/manager/proof        the list of evidence, page by page
 *   GET  /api/manager/money        what was spent, by day, agent and fix
 *   POST /api/manager/command      pause, resume, stop, approve, reject, change, dismiss
 *
 * A command is saved as a row that the runner reads. Nothing here can reach the runner, start a program or talk to an agent.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Auth } from "./auth";
import { addCommand, addStreamSeconds, eventsBefore, evidence, moneySpent, problems, proof, pulse, snapshot, streamSeconds, taskDetail, type ManagerDb } from "./manager-data";

export interface ManagerDeps {
  auth: Auth;
  ownerEmail: string;
  db: ManagerDb;
  /** Where the built page is (npm run build puts it in api/_manager). */
  files: string;
  /** Shorter in tests. */
  streamMs?: number;
}

/** After this long, sign in again. */
const SESSION_HOURS = 12;
/** A yes to the live site needs a second factor this recent, so an open laptop is not enough. */
const YES_MINUTES = 15;
const PAGES = ["", "/board", "/problems", "/evidence", "/approvals", "/budget", "/activity"];
/** One live connection. The function may run 30 seconds, and the browser connects again by itself. */
const STREAM_MS = 25_000;
/** Live updates keep a function running, and running out of that can take all of Listzero offline. */
const STREAM_HOURS_A_MONTH = 40;

const PRIVATE = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow, noarchive, nosnippet" };
const TYPES: Record<string, string> = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", woff2: "font/woff2", svg: "image/svg+xml" };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...PRIVATE, "content-type": "application/json; charset=utf-8" } });
const missing = () => new Response("Not found", { status: 404, headers: { ...PRIVATE, "content-type": "text/plain; charset=utf-8" } });

const redirect = (location: string) => new Response(null, { status: 302, headers: { ...PRIVATE, location } });

type Session = NonNullable<Awaited<ReturnType<Auth["api"]["getSession"]>>>;
/** Recent, and started with a passkey or with a password and a code. Google alone doesn't ask Listzero for a second factor. */
const isStrong = (session: Session, minutes = SESSION_HOURS * 60) =>
  ["passkey", "two-factor"].includes(String((session.session as { signInMethod?: string | null }).signInMethod)) &&
  Date.now() - new Date(session.session.createdAt).getTime() < minutes * 60_000;

export function createManager(deps: ManagerDeps) {
  const { auth, db } = deps;
  const isOwner = (session: Session) => session.user.emailVerified && session.user.email.trim().toLowerCase() === deps.ownerEmail;

  /** "in": the owner, signed in well enough. "sign in": nobody yet, or not well enough. "stranger": another account. */
  async function who(request: Request): Promise<"in" | "sign in" | "stranger"> {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return "sign in";
    if (!isOwner(session)) return "stranger";
    return isStrong(session) ? "in" : "sign in";
  }

  async function file(name: string, headers: Record<string, string> = {}): Promise<Response> {
    // One folder deep at most, and only plain names, so a path can't climb out.
    const type = TYPES[name.split(".").pop() ?? ""];
    if (!type || !/^(assets\/)?[\w-]+(\.[\w-]+)*$/.test(name)) return missing();
    try {
      return new Response(await readFile(join(deps.files, name)), { headers: { ...PRIVATE, "content-type": type, ...headers } });
    } catch {
      return missing();
    }
  }

  async function page(request: Request, path: string): Promise<Response> {
    if (request.method !== "GET" && request.method !== "HEAD") return missing();
    const asset = /^\/assets\/([\w.-]+)$/.exec(path)?.[1];
    // The sign-in page is all a visitor gets. Its files start with "login" (vite.manager.config.ts), and the fonts are in the app anyway.
    if (path === "/login") {
      if (!new URL(request.url).searchParams.has("again") && (await who(request)) === "in") return redirect("/manager");
      const response = await file("login.html");
      // "Remember this device" skips the code, and here the code is the point. So this page forgets it.
      const trust = (await auth.$context).createAuthCookie("trust_device");
      response.headers.append("set-cookie", `${trust.name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${trust.attributes.secure ? "; Secure" : ""}`);
      return response;
    }
    // A file's name changes with what is in it, so the browser may keep it.
    const keep = { "cache-control": "private, max-age=31536000, immutable" };
    if (asset && (asset.startsWith("login") || asset.endsWith(".woff2"))) return file(`assets/${asset}`, keep);
    switch (await who(request)) {
      case "stranger":
        return missing();
      case "sign in":
        return asset ? missing() : redirect("/manager/login");
    }
    if (asset) return file(`assets/${asset}`, keep);
    return PAGES.includes(path) ? file("manager.html") : missing();
  }

  async function stream(request: Request): Promise<Response> {
    const month = new Date().toISOString().slice(0, 7);
    if ((await streamSeconds(db, month)) > STREAM_HOURS_A_MONTH * 3_600) return json({ code: "STREAM_USED" }, 429);
    const from = Date.now();
    const text = new TextEncoder();
    let open = true;
    request.signal.addEventListener("abort", () => (open = false));
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (line: string) => controller.enqueue(text.encode(line));
        try {
          send("retry: 1000\n\n");
          let last = "";
          while (open && Date.now() - from < (deps.streamMs ?? STREAM_MS)) {
            const now = await pulse(db);
            if (now !== last) send(`data: ${JSON.stringify(await snapshot(db))}\n\n`);
            last = now;
            await new Promise((r) => setTimeout(r, Math.min(2_000, deps.streamMs ?? STREAM_MS)));
          }
        } catch (error) {
          if (open) console.error("[api] manager stream", error);
        }
        open = false;
        try {
          await addStreamSeconds(db, month, Math.ceil((Date.now() - from) / 1000));
          controller.close();
        } catch {
          // The browser has already gone.
        }
      },
      cancel() {
        open = false;
      },
    });
    return new Response(body, { headers: { ...PRIVATE, "content-type": "text/event-stream; charset=utf-8" } });
  }

  async function api(request: Request, name: string, fromSite: boolean): Promise<Response> {
    const { searchParams } = new URL(request.url);
    const as = await who(request);
    if (as === "stranger") return json({ code: "NOT_FOUND", message: "No such endpoint" }, 404);
    if (as === "sign in") return json({ code: "UNAUTHORIZED", message: "Sign in to open this" }, 401);
    const id = Number(searchParams.get("id"));
    const from = Number(searchParams.get("before"));
    const before = Number.isSafeInteger(from) && from > 0 ? from : null;

    if (name === "command") {
      if (request.method !== "POST" || !fromSite) return json({ code: "FORBIDDEN", message: "This request did not come from Listzero" }, 403);
      if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return json({ code: "BAD_REQUEST", message: "Send JSON" }, 400);
      const raw = await request.text();
      let body: unknown;
      try {
        body = raw.length < 4_000 ? JSON.parse(raw) : null;
      } catch {
        body = null;
      }
      const command = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
      if (command.kind === "approve") {
        const session = await auth.api.getSession({ headers: request.headers });
        if (!session || !isStrong(session, YES_MINUTES)) return json({ code: "CHECK_AGAIN", message: "Show that it's you once more, then approve." }, 403);
      }
      const done = await addCommand(db, command);
      if (done === "saved") return json({ status: true });
      return done === "bad" ? json({ code: "BAD_REQUEST", message: "That isn't a command" }, 400) : json({ code: "TOO_MANY", message: "The runner hasn't read your last commands yet" }, 429);
    }

    if (request.method !== "GET") return json({ code: "METHOD_NOT_ALLOWED", message: "Use GET" }, 405);
    switch (name) {
      case "state":
        return json(await snapshot(db));
      case "stream":
        return stream(request);
      case "events":
        return json(await eventsBefore(db, before, searchParams.get("steps") === "1"));
      case "problems":
        return json(await problems(db));
      case "proof":
        return json(await proof(db, before, searchParams.get("kind")));
      case "money":
        return json(await moneySpent(db));
      case "task": {
        const detail = Number.isSafeInteger(id) ? await taskDetail(db, id) : null;
        return detail ? json(detail) : json({ code: "NOT_FOUND", message: "There is no such task" }, 404);
      }
      case "evidence": {
        const found = Number.isSafeInteger(id) ? await evidence(db, id) : undefined;
        if (!found) return json({ code: "NOT_FOUND", message: "There is no such evidence" }, 404);
        // An agent made this, so it is only ever shown as a picture or as plain text.
        if (found.image) return new Response(new Uint8Array(found.image), { headers: { ...PRIVATE, "content-type": "image/png", "x-content-type-options": "nosniff" } });
        return new Response(found.body ?? "", { headers: { ...PRIVATE, "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" } });
      }
      default:
        return json({ code: "NOT_FOUND", message: "No such endpoint" }, 404);
    }
  }

  return {
    page,
    api,
    /**
     * Someone with a stolen ordinary session could add a passkey of their own and come back with a "second factor". So once
     * the owner has one, changing them takes a session that already used it.
     */
    async mayChangeFactors(request: Request): Promise<boolean> {
      const session = await auth.api.getSession({ headers: request.headers });
      if (!session || !isOwner(session) || isStrong(session)) return true;
      const passkeys = await auth.api.listPasskeys({ headers: request.headers });
      return passkeys.length === 0 && !(session.user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled;
    },
  };
}

export type Manager = ReturnType<typeof createManager>;
/** Everything in Better Auth that adds, removes or replaces a second factor. */
export const CHANGES_FACTORS = /^\/api\/auth\/(passkey\/(generate-register-options|verify-registration|delete-passkey)|two-factor\/(enable|disable|generate-backup-codes|get-totp-uri|view-backup-codes))$/;
