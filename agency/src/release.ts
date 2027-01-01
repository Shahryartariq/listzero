/**
 * Puts an approved change on the live site: pull request, GitHub's own checks, merge, then a look at the site itself.
 * Plain code, no agent. Each step is saved first and looks at GitHub before it acts, so a restart goes on where it was.
 */
import type { Limits } from "../config/limits";
import type { Release, Store, Task } from "../db/store";
import type { Hub } from "./hub";
import type { Site } from "./site";
import type { Workspace } from "./workspace";

/** GitHub and the site are asked this often, not every two seconds. */
const EVERY_MS = 20_000;
/** Checks usually take five minutes. */
const SLOW_CHECKS_MS = 60 * 60_000;
/** After this many failed tries in a row the owner hears about it. They go on. */
const ERRORS = 6;
/** One bad answer can be a hiccup. Three in a row are not. */
const BAD_LOOKS = 3;

export interface ReleaseNote {
  title: string;
  changes: string;
  risk: string;
  undo: string;
}

export function createReleases(options: {
  store: Store;
  hub: Hub;
  site: Site;
  workspace: Workspace;
  limits: Limits;
  now: () => Date;
  /** False when the owner has paused or stopped everything. Asked again right before the merge. */
  mayGo: () => boolean;
  /** The change has to be done again, for this reason. `fresh` starts from today's main. */
  again: (task: Task, why: string, fresh: boolean) => Promise<void>;
  finished: (task: Task) => Promise<void>;
}) {
  const { store, hub, site, workspace, limits, now } = options;
  let busy: Promise<void> | null = null;
  let asked = 0;
  let badLooks = 0;
  let errors = 0;

  const passed = (r: Release, ms: number) => now().getTime() - r.stepAt.getTime() > ms;

  async function say(release: Release, task: Task, note: string, change: Parameters<Store["setRelease"]>[1] = {}) {
    if (release.note === note && !Object.keys(change).length) return;
    await store.setRelease(release, { ...change, note });
    await store.setTask(task.id, { note });
  }
  const event = (task: Task, kind: string, text: string, detail?: string) => store.event({ kind, text, detail, taskId: task.id, problemId: task.problemId, agentId: "release-manager" });

  async function giveBack(release: Release, task: Task, why: string, fresh: boolean) {
    await store.setRelease(release, { step: "failed", note: why.split("\n")[0]!, endedAt: now() });
    if (release.pullRequest) await hub.close(release.pullRequest, task.branch!);
    await options.again(task, why, fresh);
  }

  async function send(release: Release, task: Task) {
    const parcel = await workspace.parcel(release.commit);
    const note = task.brief.release as ReleaseNote | undefined;
    const secret = task.problemId ? (await store.problem(task.problemId)).secret : false;
    await hub.send(task.branch!, parcel);
    const title = note?.title ?? task.title;
    // The pull request is public. What was found, and how, stays on the dashboard.
    const body = secret || !note ? "Approved by the owner." : `${note.changes}\n\nTo undo it: ${note.undo}\n\nApproved by the owner.`;
    const number = await hub.open(task.branch!, title, `${body}\n\n_Made by the agents in \`agency/\`._`);
    await say(release, task, "GitHub is running its own checks.", { step: "checks", pullRequest: number });
    await event(task, "live", `Opened pull request ${number}. GitHub runs its own checks.`);
  }

  async function checks(release: Release, task: Task) {
    const pull = await hub.pull(release.pullRequest!);
    if (pull.state === "merged") return merged(release, task, pull.mergeCommit!);
    if (pull.state === "closed") {
      await store.setRelease(release, { step: "failed", note: "The pull request was closed on GitHub.", endedAt: now() });
      await store.setTask(task.id, { state: "failed", note: "You closed it on GitHub." });
      if (task.problemId) await store.setProblem(task.problemId, { status: "closed" });
      return event(task, "you", `"${task.title}" was closed on GitHub, so it is dropped.`);
    }
    if (pull.mergeable === false) return giveBack(release, task, "The code changed since this was written, and the two don't fit together any more.", true);
    const { waiting, failed } = await hub.checks(pull.head);
    if (failed.length) {
      const logs = await Promise.all(failed.slice(0, 2).map(async (f) => `${f.name}: ${f.about}\n${await hub.log(f.id)}`));
      return giveBack(release, task, `GitHub's checks failed: ${failed.map((f) => f.name).join(", ")}.\n${logs.join("\n\n")}`, false);
    }
    if (waiting.length) {
      if (passed(release, SLOW_CHECKS_MS)) return say(release, task, `GitHub's checks are not finished after an hour. Look at pull request ${release.pullRequest}.`);
      return;
    }
    // Still waiting to hear whether it fits.
    if (pull.mergeable === null) return;
    if (!(await hub.same(pull.head, await workspace.parcel(release.commit))))
      return giveBack(release, task, "The pull request holds something you didn't approve, so it was not merged.", true);
    if (!options.mayGo()) return;
    await merged(release, task, await hub.merge(pull.number, pull.head));
  }

  async function merged(release: Release, task: Task, mergeCommit: string) {
    await say(release, task, "Merged. Waiting for the live site to change.", { step: "deploy", mergeCommit });
    await event(task, "live", "Merged into main. The host is putting it live.");
  }

  async function deploy(release: Release, task: Task) {
    const commit = release.mergeCommit!;
    const look = await site.look();
    const host = await hub.deployed(commit);
    // A later version also has it. An older site that can't say its version is judged by what the host says.
    const arrived = look.commit ? await hub.includes(look.commit, commit) : host === "success";
    if (!arrived) {
      const why = host === "failure" ? "The host couldn't build it" : host === null ? "The host never started on it" : "The host hasn't finished";
      if (release.step === "deploy" && (host === "failure" || passed(release, limits.deployMinutes * 60_000))) {
        const text = `"${task.title}" is merged, but the live site is still the old one. ${why}. In Vercel, open Deployments and deploy main again.`;
        await say(release, task, text, { step: "late" });
        await store.setTask(task.id, { state: "needs me" });
        await event(task, "needs you", text);
      }
      return;
    }
    if (look.troubles.length && ++badLooks < BAD_LOOKS) return;
    const fine = !look.troubles.length;
    badLooks = 0;
    await store.addEvidence({ taskId: task.id, kind: "live", title: "Looked at the live site after the change", passed: fine, commit, body: [...look.seen, `It runs version ${look.commit ?? "unknown"}`, ...look.troubles].join("\n") });
    if (task.problemId) await store.setProblem(task.problemId, { status: "fixed" });
    if (!fine) {
      const text = `"${task.title}" is live, and now something is wrong: ${look.troubles[0]} In Vercel, open Deployments and use Instant Rollback on the one before.`;
      await store.setRelease(release, { step: "failed", note: text, endedAt: now() });
      await store.setTask(task.id, { state: "needs me", note: text });
      return event(task, "needs you", text, look.troubles.join("\n"));
    }
    await store.setRelease(release, { step: "live", note: "It is live.", endedAt: now() });
    await store.setTask(task.id, { state: "done", note: "It is live, and the site works." });
    await event(task, "live", `"${task.title}" is live. The site was checked and works.`, look.seen.join("\n"));
    await options.finished(await store.task(task.id));
  }

  async function advance() {
    const release = await store.nextRelease();
    if (!release) return;
    const task = await store.task(release.taskId);
    switch (release.step) {
      case "queued":
        return send(release, task);
      case "checks":
        return checks(release, task);
      case "deploy":
      case "late":
        return deploy(release, task);
    }
  }

  return {
    /** Takes the next small step, if it is time and nothing is in the way. Never holds up the loop. */
    nudge() {
      if (busy || !options.mayGo() || now().getTime() - asked < (errors < ERRORS ? EVERY_MS : 60_000)) return;
      asked = now().getTime();
      // GitHub or the network being away for a moment is not a failure: the same step is taken again.
      busy = advance()
        .then(() => void (errors = 0))
        .catch(async (e: unknown) => {
          const why = e instanceof Error ? e.message : String(e);
          console.error("A release step didn't work, and is tried again:", why);
          const release = ++errors === ERRORS ? await store.nextRelease() : undefined;
          if (!release) return;
          const task = await store.task(release.taskId);
          await say(release, task, `It can't go on: ${why} It is tried again every minute.`);
          await event(task, "needs you", `"${task.title}" can't go live: ${why}`);
        })
        .catch(() => {})
        .finally(() => (busy = null));
    },
    settle: async () => {
      await busy;
    },
  };
}
