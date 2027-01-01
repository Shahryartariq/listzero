/** Runs a program as the agents' Linux user, with none of the runner's secrets in its environment. */
import { spawn, type ChildProcess } from "node:child_process";

export interface Account {
  uid?: number;
  gid?: number;
  home: string;
}

export interface Result {
  code: number;
  out: string;
  bytes: Buffer;
}

/** The whole environment an agent's process gets. Nothing is passed on from the runner's own. */
export const plainEnv = (account: Account): Record<string, string> => ({
  PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
  HOME: account.home,
  LANG: "C.UTF-8",
  TZ: process.env.TZ ?? "UTC",
  CI: "1",
  GIT_TERMINAL_PROMPT: "0",
  ...(process.env.PLAYWRIGHT_BROWSERS_PATH ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH } : {}),
});

/** Ends a program and everything it started. */
export function kill(child: ChildProcess) {
  if (child.pid === undefined || child.exitCode !== null) return;
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

export function createShell(account: Account) {
  return function run(
    command: string,
    args: string[],
    options: { cwd: string; signal?: AbortSignal; minutes?: number; env?: Record<string, string> },
  ): Promise<Result> {
    return new Promise((done, failed) => {
      options.signal?.throwIfAborted();
      const child = spawn(command, args, {
        cwd: options.cwd,
        env: { ...plainEnv(account), ...options.env },
        uid: account.uid,
        gid: account.gid,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      const bytes: Buffer[] = [];
      const all: Buffer[] = [];
      child.stdout.on("data", (b: Buffer) => (bytes.push(b), all.push(b)));
      child.stderr.on("data", (b: Buffer) => all.push(b));
      const stop = () => kill(child);
      const timer = setTimeout(stop, (options.minutes ?? 10) * 60_000);
      options.signal?.addEventListener("abort", stop, { once: true });
      const end = () => {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", stop);
      };
      child.on("error", (e) => (end(), failed(e)));
      child.on("close", (code) => {
        end();
        if (options.signal?.aborted) failed(options.signal.reason);
        else done({ code: code ?? 1, out: Buffer.concat(all).toString("utf8"), bytes: Buffer.concat(bytes) });
      });
    });
  };
}

export type Shell = ReturnType<typeof createShell>;
