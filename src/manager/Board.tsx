/** Every task by how far it is. */
import { useState } from "react";
import type { Open } from "./Drawer";
import { ago, LOOKS, lookOf } from "./say";
import type { Snapshot, TaskState } from "./types";

const COLUMNS: { name: string; states: TaskState[]; none: string }[] = [
  { name: "Up next", states: ["ready", "waiting"], none: "Nothing is queued" },
  { name: "Working", states: ["working"], none: "No one is working" },
  { name: "In review", states: ["in review", "blocked"], none: "Nothing to check" },
  { name: "Needs you", states: ["needs me"], none: "Nothing waits for you" },
  { name: "Finished", states: ["done", "failed"], none: "Nothing yet" },
];

export function Board({ snapshot, open }: { snapshot: Snapshot; open: (what: Open) => void }) {
  const [department, setDepartment] = useState("");
  const [agent, setAgent] = useState("");
  const now = Date.parse(snapshot.now);
  const agents = [...snapshot.departments.flatMap((d) => d.agents), ...snapshot.guild].map((a) => a.name).sort();
  const tasks = snapshot.tasks.filter((t) => t.state !== "skipped" && (!department || t.departmentId === department) && (!agent || t.agent === agent));
  return (
    <main className="page page--wide">
      <div className="top">
        <h2>Board</h2>
        <div className="filters">
          <label>
            Department
            <select value={department} onChange={(e) => setDepartment(e.target.value)}>
              <option value="">All</option>
              {snapshot.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Agent
            <select value={agent} onChange={(e) => setAgent(e.target.value)}>
              <option value="">All</option>
              {agents.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </label>
        </div>
      </div>
      <div className="board">
        {COLUMNS.map((column) => {
          const here = tasks.filter((t) => column.states.includes(t.state));
          return (
            <section key={column.name} className="tray" aria-label={column.name}>
              <h3>
                {column.name} <small>{here.length}</small>
              </h3>
              {here.length === 0 && <p>{column.none}</p>}
              <ul>
                {here.slice(0, 15).map((t) => (
                  <li key={t.id}>
                    <button type="button" className="tile" data-look={lookOf(t)} onClick={() => open({ task: t.id })}>
                      <b>{t.title}</b>
                      <span>
                        {t.agent}
                        <time dateTime={t.updatedAt}>{ago(t.updatedAt, now)}</time>
                      </span>
                      {t.state === "failed" && <i>Dropped</i>}
                      {t.state === "blocked" && <i>Stuck, getting help</i>}
                      {t.state === "working" && <i>{LOOKS.working.mark} {t.note}</i>}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </main>
  );
}
