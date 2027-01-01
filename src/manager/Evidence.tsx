/** What was proved, by task: pictures, test output, reviews, changes and looks at the live site. */
import { useCallback, useEffect, useState } from "react";
import { Paper, type Open } from "./Drawer";
import { ask } from "./live";
import { clock, dayName } from "./say";
import type { ProofLine } from "./types";

const PAGE = 40;
const KINDS = { "": "Everything", pictures: "Pictures", tests: "Tests and reviews", changes: "Changes", live: "The live site" };

export function Evidence({ newest, open }: { newest: number; open: (what: Open) => void }) {
  const [kind, setKind] = useState("");
  const [lines, setLines] = useState<ProofLine[] | null>(null);
  const [more, setMore] = useState(true);
  const [error, setError] = useState(false);

  const load = useCallback(
    async (before?: number) => {
      try {
        const page = await ask<ProofLine[]>(`proof?kind=${kind}${before ? `&before=${before}` : ""}`);
        setError(false);
        if (page.length < PAGE) setMore(false);
        setLines((now) => (before ? [...(now ?? []), ...page] : [...page, ...(now ?? []).filter((p) => p.id < (page.at(-1)?.id ?? 0))]));
      } catch {
        setError(true);
      }
    },
    [kind],
  );
  useEffect(() => {
    void load();
  }, [load, newest]);

  const groups: ProofLine[][] = [];
  for (const line of lines ?? []) {
    if (groups.at(-1)?.[0]?.taskId === line.taskId) groups.at(-1)!.push(line);
    else groups.push([line]);
  }
  return (
    <main className="page">
      <div className="top">
        <h2>Evidence</h2>
        <div className="filters">
          <label>
            Show
            <select
              value={kind}
              onChange={(e) => {
                setLines(null);
                setMore(true);
                setKind(e.target.value);
              }}
            >
              {Object.entries(KINDS).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      {error && <p role="alert">The evidence can't be loaded right now.</p>}
      {lines?.length === 0 && <p className="nothing">Nothing here yet.</p>}
      {groups.map((group) => {
        const first = group[0]!;
        return (
          <section key={first.id} className="proofs" aria-labelledby={`proof-${first.id}`}>
            <h3 id={`proof-${first.id}`}>
              <button type="button" className="link" onClick={() => open({ task: first.taskId })}>
                {first.task}
              </button>
            </h3>
            <small>
              <time dateTime={first.at}>
                {dayName(first.at)}, {clock(first.at)}
              </time>
            </small>
            {group.some((p) => p.picture) && (
              <ul className="pictures">
                {group
                  .filter((p) => p.picture)
                  .map((p) => (
                    <li key={p.id}>
                      <a href={`/api/manager/evidence?id=${p.id}`} target="_blank" rel="noreferrer">
                        <img src={`/api/manager/evidence?id=${p.id}`} alt={p.title} loading="lazy" />
                      </a>
                      <small>{p.title}</small>
                    </li>
                  ))}
              </ul>
            )}
            <ul className="lines">
              {group
                .filter((p) => !p.picture)
                .map((p) => (
                  <li key={p.id}>
                    <Paper id={p.id} title={p.title} passed={p.passed} patch={p.kind === "diff" ? `t${p.taskId}.patch` : undefined} />
                  </li>
                ))}
            </ul>
          </section>
        );
      })}
      {lines && lines.length > 0 && more && (
        <button type="button" className="quiet" onClick={() => void load(lines.at(-1)!.id)}>
          Show older
        </button>
      )}
    </main>
  );
}
