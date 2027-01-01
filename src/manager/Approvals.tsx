/** Everything that waits for the owner, and what is on its way to the live site. */
import { Decide } from "./Decide";
import type { Open } from "./Drawer";
import { useFresh } from "./live";
import { ago, clock, lookOf } from "./say";
import type { EventLine, Snapshot, TaskDetail, TaskLine } from "./types";

const STEPS = [
  { id: "queued", name: "Your yes" },
  { id: "checks", name: "GitHub's checks" },
  { id: "deploy", name: "Merged" },
  { id: "live", name: "Live and checked" },
];

export function Approvals({ snapshot, open, refresh }: { snapshot: Snapshot; open: (what: Open) => void; refresh: () => Promise<void> }) {
  const waiting = snapshot.tasks.filter((t) => lookOf(t) === "you").sort((a, b) => Number(!!b.approval) - Number(!!a.approval) || a.id - b.id);
  const { data } = useFresh<EventLine[]>("events", snapshot.events[0]?.id ?? 0);
  const decided = (data ?? []).filter((e) => e.kind === "you" && e.taskId).slice(0, 8);
  const { release } = snapshot;
  const at = release ? STEPS.findIndex((s) => s.id === (release.step === "late" ? "deploy" : release.step)) : -1;
  return (
    <main className="page">
      <h2>Approvals</h2>
      {release && (
        <section className="way" aria-labelledby="way">
          <h3 id="way">On its way</h3>
          <button type="button" className="link" onClick={() => open({ task: release.taskId })}>
            {snapshot.tasks.find((t) => t.id === release.taskId)?.title ?? "An approved change"}
          </button>
          <ol>
            {STEPS.map((s, i) => (
              <li key={s.id} data-step={i <= at ? "done" : i === at + 1 ? "now" : undefined}>
                {s.name}
              </li>
            ))}
          </ol>
          <p role="status">{release.note}</p>
        </section>
      )}
      {waiting.length === 0 && <p className="nothing">Nothing waits for you.</p>}
      <ul className="asks">
        {waiting.map((t) => (
          <li key={t.id}>
            <Waiting task={t} snapshot={snapshot} open={open} refresh={refresh} />
          </li>
        ))}
      </ul>
      {decided.length > 0 && (
        <section>
          <h3>Your last answers</h3>
          <ul className="lines">
            {decided.map((e) => (
              <li key={e.id}>
                <button type="button" className="link" onClick={() => open({ task: e.taskId! })}>
                  {e.text}
                </button>
                <small>
                  <time dateTime={e.at}>
                    {clock(e.at)}, {ago(e.at, Date.parse(snapshot.now)) === "now" ? "just now" : `${ago(e.at, Date.parse(snapshot.now))} ago`}
                  </time>
                </small>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

function Waiting({ task, snapshot, open, refresh }: { task: TaskLine; snapshot: Snapshot; open: (what: Open) => void; refresh: () => Promise<void> }) {
  const { data } = useFresh<TaskDetail>(`task?id=${task.id}`, Date.parse(task.updatedAt));
  const picture = data?.evidence.find((e) => e.picture);
  const proofs = data?.evidence.filter((e) => e.passed !== null && e.kind !== "live") ?? [];
  const passed = proofs.filter((e) => e.passed).length;
  return (
    <article className="slab" aria-labelledby={`ask-${task.id}`}>
      <div>
        <h3 id={`ask-${task.id}`}>{task.title}</h3>
        {!task.approval && <p>{task.note}</p>}
        {picture && (
          <a href={`/api/manager/evidence?id=${picture.id}`} target="_blank" rel="noreferrer">
            <img src={`/api/manager/evidence?id=${picture.id}`} alt={picture.title} loading="lazy" />
          </a>
        )}
        {proofs.length > 0 && (
          <p>
            <span className={passed === proofs.length ? "pass" : undefined}>{passed === proofs.length && "✓ "}</span>
            {passed} of {proofs.length} checks passed.
          </p>
        )}
        <button type="button" className="quiet" onClick={() => open({ task: task.id })}>
          See everything
        </button>
      </div>
      <Decide task={task} feedback={data?.task.feedback} note={data?.release ?? null} snapshot={snapshot} refresh={refresh} />
    </article>
  );
}
