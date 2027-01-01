/** Everything that happened, newest first, by day. */
import { useCallback, useEffect, useState } from "react";
import type { Open } from "./Drawer";
import { ask } from "./live";
import { clock, dayName } from "./say";
import type { EventLine } from "./types";

const PAGE = 60;

export function Activity({ newest, open }: { newest: number; open: (what: Open) => void }) {
  const [events, setEvents] = useState<EventLine[] | null>(null);
  const [steps, setSteps] = useState(false);
  const [more, setMore] = useState(true);
  const [error, setError] = useState(false);

  const load = useCallback(
    async (before?: number) => {
      try {
        const page = await ask<EventLine[]>(`events?steps=${steps ? 1 : 0}${before ? `&before=${before}` : ""}`);
        setError(false);
        if (page.length < PAGE) setMore(false);
        setEvents((now) => {
          if (before) return [...(now ?? []), ...page];
          // New lines go on top. Older pages already opened stay.
          const oldest = page.at(-1)?.id ?? 0;
          return [...page, ...(now ?? []).filter((e) => e.id < oldest)];
        });
      } catch {
        setError(true);
      }
    },
    [steps],
  );

  useEffect(() => {
    void load();
  }, [load, newest]);

  const days: { day: string; events: EventLine[] }[] = [];
  for (const e of events ?? []) {
    const day = dayName(e.at);
    if (days.at(-1)?.day !== day) days.push({ day, events: [] });
    days.at(-1)!.events.push(e);
  }

  return (
    <main className="page">
      <div className="top">
        <h2>Activity</h2>
        <label>
          <input
            type="checkbox"
            checked={steps}
            onChange={(e) => {
              setEvents(null);
              setMore(true);
              setSteps(e.target.checked);
            }}
          />
          Show every step
        </label>
      </div>
      {error && <p role="alert">The log can't be loaded right now.</p>}
      {events?.length === 0 && <p>Nothing has happened yet. It fills up once the runner is on.</p>}
      {days.map(({ day, events: list }) => (
        <section key={day} aria-label={day}>
          <h3>{day}</h3>
          <EventList events={list} open={open} />
        </section>
      ))}
      {events && events.length > 0 && more && (
        <button type="button" className="quiet" onClick={() => void load(events.at(-1)!.id)}>
          Show older
        </button>
      )}
    </main>
  );
}

const LOUD: Record<string, string> = { "needs you": "you", refused: "you", failed: "you", "sent back": "you", proven: "good", found: "good", live: "good", learned: "good" };

export function EventList({ events, open }: { events: EventLine[]; open?: (what: Open) => void }) {
  return (
    <ol className="events">
      {events.map((e) => (
        <li key={e.id} data-tone={LOUD[e.kind]}>
          <time dateTime={e.at}>{clock(e.at)}</time>
          <div>
            {open && e.taskId ? (
              <button type="button" className="link" onClick={() => open({ task: e.taskId! })}>
                {e.text}
              </button>
            ) : (
              <p>{e.text}</p>
            )}
            {e.detail && (
              <details>
                <summary>Details</summary>
                <pre>{e.detail}</pre>
              </details>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
