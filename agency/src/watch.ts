/**
 * Improve's eyes: the live site, the version it runs, and the checks on main. Plain code looks; an agent is asked only
 * when a check failed and someone has to work out why.
 */
import type { Limits } from "../config/limits";
import type { Store, Task } from "../db/store";
import type { Hub } from "./hub";
import type { Site } from "./site";
import type { createSteps } from "./steps";

/** After something looked wrong, look again this soon before saying so. */
const AGAIN_MS = 60_000;

export function createWatch(options: { store: Store; hub: Hub; site: Site; limits: Limits; now: () => Date; steps: Pick<ReturnType<typeof createSteps>, "newTask" | "askOwner"> }) {
  const { store, hub, site, limits, now, steps } = options;
  let busy: Promise<void> | null = null;
  let next = 0;
  let suspect = "";

  /** One question for the owner about the site at a time. It goes away by itself when the site is well again. */
  async function tellOwner(trouble: string) {
    const open = (await store.openTasks()).find((t: Task) => t.kind === "watch" && t.state === "needs me");
    if (!trouble) {
      if (!open) return;
      await store.setTask(open.id, { state: "done", note: "It is well again." });
      return store.event({ kind: "live", text: "The live site is well again.", taskId: open.id, agentId: open.agentId });
    }
    if (open) return;
    const task = await steps.newTask("watch", { title: "The live site needs a look", state: "needs me", note: trouble });
    await steps.askOwner(task, trouble);
  }

  async function look() {
    const [seen, main] = await Promise.all([site.look(), hub.main()]);
    // A release in progress looks at the site itself.
    if (await store.nextRelease()) return;
    const old = now().getTime() - main.at.getTime() > limits.deployMinutes * 60_000;
    const behind = seen.commit !== null && old && !(await hub.includes(seen.commit, main.commit));
    const trouble = seen.troubles.length
      ? `Something is wrong on the live site: ${seen.troubles.join(" ")}`
      : behind
        ? "The live site doesn't have the last merge. In Vercel, open Deployments and deploy main again."
        : "";
    if (trouble && trouble !== suspect) {
      suspect = trouble;
      next = now().getTime() + AGAIN_MS;
      return;
    }
    suspect = trouble;
    await tellOwner(trouble);

    const { failed } = await hub.checks(main.commit);
    if (!failed.length || (await store.last("watch"))?.brief.commit === main.commit) return;
    const facts = await Promise.all(failed.slice(0, 3).map(async (f) => `${f.name}: ${f.about}\n${await hub.log(f.id)}`));
    await steps.newTask("watch", { title: "Find out why a check failed on main", brief: { commit: main.commit, facts: facts.join("\n\n").slice(0, 12_000) } });
  }

  return {
    nudge() {
      if (busy || now().getTime() < next) return;
      next = now().getTime() + limits.watchMinutes * 60_000;
      busy = look()
        .catch((e: unknown) => console.error("The look at the live site didn't work:", e instanceof Error ? e.message : e))
        .finally(() => (busy = null));
    },
    settle: async () => {
      await busy;
    },
  };
}
