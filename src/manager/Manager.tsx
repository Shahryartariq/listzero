/** The frame of Mission Control: the pages, the controls that stop everything, and the drawer. */
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Activity } from "./Activity";
import { Approvals } from "./Approvals";
import { Board } from "./Board";
import { Budget } from "./Budget";
import { Drawer, type Open } from "./Drawer";
import { Evidence } from "./Evidence";
import { tell, useSnapshot } from "./live";
import { Overview } from "./Overview";
import { Problems } from "./Problems";
import { ago, lookOf, money, runnerNow } from "./say";
import type { Snapshot } from "./types";

const PAGES = [
  { path: "/manager", name: "Overview" },
  { path: "/manager/board", name: "Board" },
  { path: "/manager/problems", name: "Problems" },
  { path: "/manager/evidence", name: "Evidence" },
  { path: "/manager/approvals", name: "Approvals" },
  { path: "/manager/budget", name: "Budget" },
  { path: "/manager/activity", name: "Activity" },
];

export function Manager() {
  const { snapshot, lost, look } = useSnapshot();
  const [path, setPath] = useState(window.location.pathname);
  const [open, setOpen] = useState<Open | null>(null);
  const here = useRef<HTMLAnchorElement>(null);
  const waiting = snapshot?.tasks.filter((t) => lookOf(t) === "you").length ?? 0;
  const newest = snapshot?.events[0]?.id ?? 0;
  const page = PAGES.find((p) => p.path === path) ?? PAGES[0]!;

  useEffect(() => {
    const back = () => setPath(window.location.pathname);
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  useEffect(() => {
    document.title = `${page.name} · Mission Control`;
    // On a phone the row of pages is wider than the screen.
    here.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [page]);

  const go = (event: MouseEvent, to: string) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    window.history.pushState(null, "", to);
    setPath(to);
  };

  return (
    <div className="room">
      <header>
        <h1>Mission Control</h1>
        <nav aria-label="Pages">
          {PAGES.map((p) => (
            <a key={p.path} ref={p === page ? here : undefined} href={p.path} aria-current={p === page ? "page" : undefined} onClick={(e) => go(e, p.path)}>
              {p.name}
              {p.name === "Approvals" && waiting > 0 && (
                <span className="count">
                  {waiting}
                  <span className="hidden"> waiting</span>
                </span>
              )}
            </a>
          ))}
        </nav>
        {snapshot && <Controls snapshot={snapshot} refresh={look} />}
      </header>
      {snapshot && <Notice snapshot={snapshot} lost={lost} />}
      {!snapshot && (
        <p className="blank" role="status">
          {lost ? "Listzero can't be reached. Trying again…" : "Opening…"}
        </p>
      )}
      {snapshot && page.name === "Overview" && <Overview snapshot={snapshot} open={setOpen} />}
      {snapshot && page.name === "Board" && <Board snapshot={snapshot} open={setOpen} />}
      {snapshot && page.name === "Problems" && <Problems snapshot={snapshot} open={setOpen} />}
      {snapshot && page.name === "Evidence" && <Evidence newest={newest} open={setOpen} />}
      {snapshot && page.name === "Approvals" && <Approvals snapshot={snapshot} open={setOpen} refresh={look} />}
      {snapshot && page.name === "Budget" && <Budget snapshot={snapshot} />}
      {snapshot && page.name === "Activity" && <Activity newest={newest} open={setOpen} />}
      {snapshot && open && <Drawer open={open} snapshot={snapshot} show={setOpen} refresh={look} close={() => setOpen(null)} />}
    </div>
  );
}

/** One line under the header when something about the runner should be known. */
function Notice({ snapshot, lost }: { snapshot: Snapshot; lost: boolean }) {
  const state = runnerNow(snapshot);
  const { runner } = snapshot;
  const text = lost
    ? "The connection was lost. What you see may be old."
    : state === "never"
      ? "The runner has never been on. docs/agency/RUNNING.md shows how to start it."
      : state === "off"
        ? `The runner is off. It was last seen ${ago(runner!.heartbeatAt, Date.parse(snapshot.now))} ago. Nothing is running.`
        : runner!.reason;
  return (
    <p className="notice" role="status" data-calm={!lost && state === "running"}>
      {text}
    </p>
  );
}

function Controls({ snapshot, refresh }: { snapshot: Snapshot; refresh: () => Promise<void> }) {
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ask = useRef<HTMLDialogElement>(null);
  const state = runnerNow(snapshot);
  const paused = snapshot.runner?.pausedByOwner === true || snapshot.pending.at(-1) === "pause";
  const on = state === "running" || state === "paused";
  const waiting = sent !== null && snapshot.pending.includes(sent);

  const send = async (kind: string) => {
    setSent(kind);
    setError(await tell({ kind }));
    await refresh();
  };

  return (
    <div className="controls">
      {error && <p role="alert">{error}</p>}
      <button type="button" disabled={waiting || state === "never" || state === "stopped"} onClick={() => void send(paused ? "resume" : "pause")}>
        {waiting && sent === "pause" ? "Pausing…" : waiting && sent === "resume" ? "Resuming…" : paused ? "Resume" : "Pause"}
      </button>
      <button type="button" className="quiet" disabled={!on || snapshot.pending.includes("stop")} onClick={() => ask.current?.showModal()}>
        Stop
      </button>
      <dialog ref={ask} aria-labelledby="stop-title" className="sure">
        <h2 id="stop-title">Stop everything?</h2>
        <p>The agents end now and the runner turns itself off. You start it again on its own machine, not from here. To take a break, use Pause.</p>
        <form method="dialog">
          <button onClick={() => void send("stop")}>Stop everything</button>
          <button className="quiet">Keep it on</button>
        </form>
      </dialog>
    </div>
  );
}

/** Today's money, as a number and a bar. */
export function Spent({ snapshot }: { snapshot: Snapshot }) {
  if (!snapshot.money) return null;
  const { today, dailyLimit, month, monthlyLimit } = snapshot.money;
  return (
    <div className="spent">
      <p>
        <strong>{money(today)}</strong> of ${dailyLimit} today
      </p>
      <meter min={0} max={dailyLimit} value={Math.min(today, dailyLimit)} aria-label="Spent today" />
      <p>
        {money(month)} of ${monthlyLimit} this month
      </p>
    </div>
  );
}
