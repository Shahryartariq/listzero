/** Every problem the agents found, and how far its fix is. */
import { useState } from "react";
import type { Open } from "./Drawer";
import { useFresh } from "./live";
import { ago, PROBLEM, problemName, SEVERITY } from "./say";
import type { ProblemLine, Snapshot } from "./types";

export function Problems({ snapshot, open }: { snapshot: Snapshot; open: (what: Open) => void }) {
  const [show, setShow] = useState("");
  const { data, lost } = useFresh<ProblemLine[]>("problems", snapshot.events[0]?.id ?? 0);
  const now = Date.parse(snapshot.now);
  const list = (data ?? []).filter((p) => !show || p.status === show);
  return (
    <main className="page">
      <div className="top">
        <h2>Problems</h2>
        <div className="filters">
          <label>
            Show
            <select value={show} onChange={(e) => setShow(e.target.value)}>
              <option value="">All</option>
              {Object.entries(PROBLEM).map(([id, word]) => (
                <option key={id} value={id}>
                  {word}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      {lost && <p role="alert">The problems can't be loaded right now.</p>}
      {data && list.length === 0 && <p className="nothing">{show ? "None right now." : "None found yet. The agents look for them once the runner is on."}</p>}
      <ul className="problems">
        {list.map((p) => (
          <li key={p.id}>
            <button type="button" className="slab" disabled={!p.fix} onClick={() => p.fix && open({ task: p.fix.taskId })}>
              <span className="severity" data-severity={p.severity}>
                <span aria-hidden="true">{SEVERITY[p.severity].mark}</span> {SEVERITY[p.severity].word}
              </span>
              <b>{p.title}</b>
              <span>
                <code>{problemName(p.id)}</code> {p.place}
                {p.secret && ", kept private"}
              </span>
              <span className="status" data-status={p.status}>
                {PROBLEM[p.status]}
                <small>{p.fix ? p.fix.note : "Not looked at yet"}</small>
              </span>
              <time dateTime={p.foundAt}>{ago(p.foundAt, now)}</time>
            </button>
          </li>
        ))}
      </ul>
    </main>
  );
}
