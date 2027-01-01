/**
 * The runner's own line to GitHub. Agents never see it or its token. A change is sent through GitHub's API, not with
 * `git push`, so the token stays inside this process: no program is started with it and no file holds it.
 */
import { REQUIRED_CHECKS } from "../config/site";
import type { Parcel } from "./workspace";

export interface Checks {
  /** Required ones that haven't finished, or haven't started. */
  waiting: string[];
  failed: { name: string; id: number; about: string }[];
}

export interface Pull {
  number: number;
  state: "open" | "merged" | "closed";
  head: string;
  /** null while GitHub is still working it out. */
  mergeable: boolean | null;
  mergeCommit: string | null;
}

export interface Hub {
  /** False without a token: then everything works except putting a change live. */
  canRelease: boolean;
  /** Puts the change on a branch of its own. Returns its commit there. */
  send(branch: string, parcel: Parcel): Promise<string>;
  /** Opens the pull request, or finds the one already open for this branch. */
  open(branch: string, title: string, body: string): Promise<number>;
  pull(number: number): Promise<Pull>;
  /** True if that commit holds exactly the files of the parcel. */
  same(commit: string, parcel: Parcel): Promise<boolean>;
  merge(number: number, head: string): Promise<string>;
  close(number: number, branch: string): Promise<void>;
  checks(commit: string): Promise<Checks>;
  /** The end of a failed check's output. */
  log(checkId: number): Promise<string>;
  /** What the host says about putting this commit live. null: it never started. */
  deployed(commit: string): Promise<"success" | "pending" | "failure" | null>;
  /** True if `commit` is, or comes after, `earlier`. */
  includes(commit: string, earlier: string): Promise<boolean>;
  main(): Promise<{ commit: string; at: Date }>;
}

class GitHubError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function createHub(options: { repo: string; token?: string; baseUrl?: string; fetch?: typeof fetch }): Hub {
  const go = options.fetch ?? fetch;
  const base = `${options.baseUrl ?? "https://api.github.com"}/repos/${options.repo}`;

  async function call(method: string, path: string, body?: unknown): Promise<Response> {
    const response = await go(`${base}${path}`, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "listzero-mission-control",
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    if (response.ok) return response;
    const { message } = (await response.json().catch(() => ({}))) as { message?: string };
    throw new GitHubError(response.status, `GitHub answered ${response.status} to ${method} ${path.split("?")[0]}${message ? `: ${message}` : ""}`);
  }
  const ask = async <T>(method: string, path: string, body?: unknown) => (await (await call(method, path, body)).json()) as T;
  const notFound = (error: unknown) => error instanceof GitHubError && error.status === 404;

  const hub: Hub = {
    canRelease: !!options.token,

    async send(branch, parcel) {
      const entries = [];
      for (const { path, mode, bytes } of parcel.files) {
        const sha = bytes && (await ask<{ sha: string }>("POST", "/git/blobs", { content: bytes.toString("base64"), encoding: "base64" })).sha;
        entries.push({ path, mode, type: "blob", sha });
      }
      const { tree } = await ask<{ tree: { sha: string } }>("GET", `/git/commits/${parcel.parent}`);
      const made = await ask<{ sha: string }>("POST", "/git/trees", { base_tree: tree.sha, tree: entries });
      // A tree's name is worked out from every file in it, so equal names mean equal files.
      if (made.sha !== parcel.tree) throw new Error("What reached GitHub is not what was approved, so it was not used.");
      const { sha } = await ask<{ sha: string }>("POST", "/git/commits", { message: parcel.message, tree: made.sha, parents: [parcel.parent], author: parcel.author, committer: parcel.author });
      try {
        await call("POST", "/git/refs", { ref: `refs/heads/${branch}`, sha });
      } catch (error) {
        // Left from an earlier version of the same work.
        if (!(error instanceof GitHubError) || error.status !== 422) throw error;
        await call("PATCH", `/git/refs/heads/${branch}`, { sha, force: true });
      }
      return sha;
    },

    async open(branch, title, body) {
      const [owner] = options.repo.split("/");
      const [there] = await ask<{ number: number }[]>("GET", `/pulls?state=open&head=${owner}:${encodeURIComponent(branch)}`);
      if (there) return there.number;
      return (await ask<{ number: number }>("POST", "/pulls", { title, body, head: branch, base: "main" })).number;
    },

    async pull(number) {
      const p = await ask<{ state: string; merged: boolean; mergeable: boolean | null; merge_commit_sha: string | null; head: { sha: string } }>("GET", `/pulls/${number}`);
      return { number, state: p.merged ? "merged" : p.state === "closed" ? "closed" : "open", head: p.head.sha, mergeable: p.mergeable, mergeCommit: p.merged ? p.merge_commit_sha : null };
    },

    async same(commit, parcel) {
      const c = await ask<{ tree: { sha: string }; parents: { sha: string }[] }>("GET", `/git/commits/${commit}`);
      return c.tree.sha === parcel.tree && c.parents.length === 1 && c.parents[0]!.sha === parcel.parent;
    },

    async merge(number, head) {
      return (await ask<{ sha: string }>("PUT", `/pulls/${number}/merge`, { sha: head, merge_method: "merge" })).sha;
    },

    async close(number, branch) {
      await call("PATCH", `/pulls/${number}`, { state: "closed" });
      await call("DELETE", `/git/refs/heads/${branch}`).catch(() => {});
    },

    async checks(commit) {
      const { check_runs: runs } = await ask<{ check_runs: { id: number; name: string; status: string; conclusion: string | null; output: { title: string | null; summary: string | null } }[] }>(
        "GET",
        `/commits/${commit}/check-runs?per_page=100&filter=latest`,
      );
      const fine = ["success", "neutral", "skipped"];
      return {
        waiting: REQUIRED_CHECKS.filter((name) => !runs.some((r) => r.name === name && r.status === "completed")),
        failed: runs
          .filter((r) => r.status === "completed" && !fine.includes(r.conclusion ?? ""))
          .map((r) => ({ id: r.id, name: r.name, about: [r.output.title, r.output.summary].filter(Boolean).join(". ") || `It ended as "${r.conclusion}".` })),
      };
    },

    async log(checkId) {
      try {
        // For GitHub's own checks the job has the same number. Each line starts with its time.
        const text = await (await call("GET", `/actions/jobs/${checkId}/logs`)).text();
        const lines = text.replace(/^\S+Z /gm, "").split("\n");
        const last = lines.findLastIndex((l) => l.startsWith("##[error]"));
        return lines.slice(Math.max(0, last - 40), last === -1 ? undefined : last + 1).slice(-60).join("\n");
      } catch {
        return "";
      }
    },

    async deployed(commit) {
      const { statuses } = await ask<{ statuses: { context: string; state: string }[] }>("GET", `/commits/${commit}/status`);
      const state = statuses.find((s) => s.context.startsWith("Vercel"))?.state;
      return state === undefined ? null : state === "success" || state === "pending" ? state : "failure";
    },

    async includes(commit, earlier) {
      if (commit === earlier) return true;
      try {
        const { status } = await ask<{ status: string }>("GET", `/compare/${earlier}...${commit}`);
        return status === "ahead" || status === "identical";
      } catch (error) {
        if (notFound(error)) return false;
        throw error;
      }
    },

    async main() {
      const c = await ask<{ sha: string; commit: { committer: { date: string } } }>("GET", "/commits/main");
      return { commit: c.sha, at: new Date(c.commit.committer.date) };
    },
  };
  return hub;
}
