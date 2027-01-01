/** The first page: the zero, what needs the owner, and who is working. */
import { useEffect, useRef, useState } from "react";
import type { Open } from "./Drawer";
import { Spent } from "./Manager";
import { ago, coordinatorLine, count, departmentNow, LOOKS, lookOf } from "./say";
import type { Place, Ring } from "./scene";
import type { Snapshot } from "./types";

export function Overview({ snapshot, open }: { snapshot: Snapshot; open: (what: Open) => void }) {
  const now = Date.parse(snapshot.now);
  const working = snapshot.tasks.filter((t) => t.state === "working");
  const needsYou = snapshot.tasks.filter((t) => lookOf(t) === "you");
  const waiting = snapshot.tasks.filter((t) => t.state === "ready" || t.state === "waiting");
  return (
    <main className="overview">
      <Zero snapshot={snapshot} open={open} />
      <aside>
        {needsYou.length > 0 && (
          <section className="ask" aria-labelledby="needs">
            <h2 id="needs">{needsYou.length === 1 ? "One thing needs you" : `${needsYou.length} things need you`}</h2>
            <ul>
              {needsYou.map((t) => (
                <li key={t.id}>
                  <p>{t.note}</p>
                  <button type="button" onClick={() => open({ task: t.id })}>
                    {t.approval ? "See the proof" : "See what happened"}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <section className="now" aria-labelledby="now">
          <h2 id="now">Working now</h2>
          {working.length === 0 ? (
            <p>No one is working right now.</p>
          ) : (
            <ul>
              {working.map((t) => (
                <li key={t.id}>
                  <button type="button" className="row" onClick={() => open({ task: t.id })}>
                    <b>{t.agent}</b>
                    <time dateTime={t.updatedAt}>{ago(t.updatedAt, now)}</time>
                    <span>{t.note || t.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </aside>
      <footer>
        <dl>
          <Number name="working" value={working.length} />
          <Number name="up next" value={waiting.length} />
          <Number name={needsYou.length === 1 ? "needs you" : "need you"} value={needsYou.length} hot />
          <Number name={snapshot.counts.problemsOpen === 1 ? "open problem" : "open problems"} value={snapshot.counts.problemsOpen} />
          <Number name="fixed this week" value={snapshot.counts.fixedThisWeek} />
          <Number name="tokens today" value={count(snapshot.counts.tokensToday)} />
        </dl>
        <Spent snapshot={snapshot} />
      </footer>
    </main>
  );
}

function Number({ name, value, hot }: { name: string; value: number | string; hot?: boolean }) {
  return (
    <div data-hot={hot && value !== 0 ? "" : undefined}>
      <dt>{name}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/**
 * The seven departments. They are a plain list of buttons, which is what a keyboard and a screen reader use. With 3D, the
 * list is laid out around the ring; on a phone, or without 3D, it stays a list.
 */
function Zero({ snapshot, open }: { snapshot: Snapshot; open: (what: Open) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const ring = useRef<Ring | null>(null);
  const [places, setPlaces] = useState<{ blocks: Place[]; middle: { x: number; y: number } } | null>(null);
  const [pointed, setPointed] = useState<number | null>(null);
  const seen = useRef<number | null>(null);
  const latest = useRef({ snapshot, open });
  latest.current = { snapshot, open };
  const looks = snapshot.departments.map((d) => departmentNow(snapshot, d.id).look);
  const key = looks.join();

  useEffect(() => {
    let gone = false;
    let watch: ResizeObserver | undefined;
    // three.js is only fetched here, after the words are on the page.
    void import("./scene").then(({ drawRing }) => {
      if (gone || !host.current) return;
      const drawn = drawRing(host.current, {
        still: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        onPick: (i) => {
          const d = latest.current.snapshot.departments[i];
          if (d) latest.current.open({ department: d.id });
        },
        onPoint: setPointed,
        onMove: () => setPlaces(ring.current?.places() ?? null),
      });
      if (!drawn) return;
      ring.current = drawn;
      drawn.show(latest.current.snapshot.departments.map((d) => departmentNow(latest.current.snapshot, d.id).look));
      setPlaces(drawn.places());
      watch = new ResizeObserver(() => {
        drawn.resize();
        setPlaces(drawn.places());
      });
      watch.observe(host.current);
    });
    return () => {
      gone = true;
      watch?.disconnect();
      ring.current?.close();
      ring.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ring.current) return;
    ring.current.show(key.split(",") as Parameters<Ring["show"]>[0]);
    setPlaces(ring.current.places());
  }, [key]);

  useEffect(() => {
    ring.current?.point(pointed);
  }, [pointed]);

  // Work handed on since the last look travels along the ring. What happened before the page opened doesn't.
  useEffect(() => {
    const before = seen.current;
    seen.current = snapshot.events[0]?.id ?? 0;
    if (before === null) return;
    const index = (id: string | null) => (id === null ? null : snapshot.departments.findIndex((d) => d.id === id));
    for (const e of snapshot.events) if (e.id > before && e.kind === "handoff") ring.current?.handOff(index(e.from), index(e.to));
  }, [snapshot]);

  return (
    <section className="zero" aria-label="Departments" data-ring={places ? "" : undefined}>
      <div ref={host} className="scene" />
      <ul>
        {snapshot.departments.map((d, i) => {
          const { look, line } = departmentNow(snapshot, d.id);
          const place = places?.blocks[i];
          return (
            <li key={d.id} data-far={place?.far} style={place && { left: place.x, top: place.y }}>
              <button type="button" data-look={look} data-on={pointed === i ? "" : undefined} onClick={() => open({ department: d.id })} onPointerEnter={() => setPointed(i)} onPointerLeave={() => setPointed(null)} onFocus={() => setPointed(i)} onBlur={() => setPointed(null)}>
                <b>{d.name}</b>
                <i>
                  <span aria-hidden="true">{LOOKS[look].mark}</span> {LOOKS[look].word}
                </i>
                <span>{line}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="middle" style={places ? { left: places.middle.x, top: places.middle.y } : undefined}>
        <b>Coordinator</b>
        {coordinatorLine(snapshot)}
      </p>
    </section>
  );
}
