/** Slides in from the side with one task or one department. */
import { useEffect, useRef, useState } from "react";
import { EventList } from "./Activity";
import { ask, tell } from "./live";
import { ago, count, departmentNow, LOOKS, lookOf, money, problemName } from "./say";
import type { Snapshot, TaskDetail } from "./types";

export type Open = { task: number } | { department: string };

interface Props {
  open: Open;
  snapshot: Snapshot;
  show: (what: Open) => void;
  refresh: () => Promise<void>;
  close: () => void;
}

export function Drawer(props: Props) {
  const { open, close } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  const key = "task" in open ? `t${open.task}` : open.department;
  useEffect(() => {
    dialog.current?.scrollTo(0, 0);
  }, [key]);
  return (
    <dialog
      ref={dialog}
      className="drawer"
      aria-labelledby="drawer-title"
      onClose={close}
      onClick={(e) => {
        // A click on the dimmed page beside it.
        if (e.target === dialog.current) dialog.current.close();
      }}
    >
      <div className="drawer__in">
        <button type="button" className="quiet drawer__close" onClick={() => dialog.current?.close()}>
          Close
        </button>
        {"task" in open ? <TaskView key={key} {...props} id={open.task} /> : <DepartmentView {...props} id={open.department} />}
      </div>
    </dialog>
  );
}

function DepartmentView({ snapshot, show, id }: Props & { id: string }) {
  const department = snapshot.departments.find((d) => d.id === id);
  if (!department) return <h2 id="drawer-title">There is no such department</h2>;
  const { look, tasks } = departmentNow(snapshot, id);
  return (
    <>
      <h2 id="drawer-title">{department.name}</h2>
      <p className="state" data-look={look}>
        <span aria-hidden="true">{LOOKS[look].mark}</span> {LOOKS[look].word}
      </p>
      <p>{department.purpose}</p>
      <h3>Who works here</h3>
      {department.agents.length === 0 && <p>No one yet. This department joins in the next milestone.</p>}
      <ul className="lines">
        {department.agents.map((a) => (
          <li key={a.name}>
            <b>{a.name}</b>
            <p>{a.role}</p>
            <small>
              {a.model}
              {a.skills.length > 0 && `. Using: ${a.skills.join(", ")}`}
            </small>
          </li>
        ))}
      </ul>
      {tasks.length > 0 && <h3>Tasks</h3>}
      <ul className="lines">
        {tasks.map((t) => (
          <li key={t.id}>
            <button type="button" className="link" onClick={() => show({ task: t.id })}>
              {t.title}
            </button>
            <p>{t.note}</p>
            <small>
              {LOOKS[lookOf(t)].word}, {ago(t.updatedAt, Date.parse(snapshot.now))}
            </small>
          </li>
        ))}
      </ul>
    </>
  );
}

function TaskView({ snapshot, id, refresh }: Props & { id: number }) {
  const [detail, setDetail] = useState<TaskDetail | null>(null);
  const [error, setError] = useState(false);
  const newest = snapshot.events[0]?.id;
  const updated = snapshot.tasks.find((t) => t.id === id)?.updatedAt;
  useEffect(() => {
    let gone = false;
    ask<TaskDetail>(`task?id=${id}`).then(
      (d) => !gone && setDetail(d),
      () => !gone && setError(true),
    );
    return () => {
      gone = true;
    };
  }, [id, newest, updated]);

  if (!detail) return <h2 id="drawer-title">{error ? "This task can't be loaded right now" : "Opening…"}</h2>;
  const { task, problem, evidence, runs } = detail;
  const look = lookOf(task);
  const pictures = evidence.filter((e) => e.picture);
  const papers = evidence.filter((e) => !e.picture);
  const cost = runs.reduce((sum, r) => sum + r.costUsd, 0);

  return (
    <>
      <h2 id="drawer-title">{task.title}</h2>
      <p className="state" data-look={look}>
        <span aria-hidden="true">{LOOKS[look].mark}</span> {LOOKS[look].word}
        {task.attempt > 1 && `, try ${task.attempt}`}
      </p>
      <p>{task.note}</p>
      {look === "you" && <Decide detail={detail} snapshot={snapshot} refresh={refresh} />}

      {pictures.length > 0 && (
        <ul className="pictures">
          {pictures.map((p) => (
            <li key={p.id}>
              <a href={`/api/manager/evidence?id=${p.id}`} target="_blank" rel="noreferrer">
                <img src={`/api/manager/evidence?id=${p.id}`} alt={p.title} loading="lazy" />
              </a>
              <small>{p.title}</small>
            </li>
          ))}
        </ul>
      )}

      {papers.length > 0 && <h3>Proof</h3>}
      <ul className="lines">
        {papers.map((e) => (
          <li key={e.id}>
            <Paper {...e} patch={e.kind === "diff" ? `${task.problemId ? problemName(task.problemId).toLowerCase() : "change"}-t${task.id}.patch` : undefined} />
          </li>
        ))}
      </ul>

      {problem && (
        <>
          <h3>
            The problem <code>{problemName(problem.id)}</code>
          </h3>
          <p>{problem.title}</p>
          <ol className="steps">
            {problem.steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
          <p>
            <b>Should happen:</b> {problem.expected}
          </p>
          <p>
            <b>Happens:</b> {problem.actual}
          </p>
        </>
      )}

      {task.criteria.length > 0 && (
        <>
          <h3>Done when</h3>
          <ul className="dots">
            {task.criteria.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </>
      )}

      {runs.length > 0 && (
        <>
          <h3>Who worked on it</h3>
          <ul className="lines">
            {runs.map((r) => (
              <li key={r.startedAt}>
                <b>{r.agent}</b>
                <small>
                  {r.result ?? "working"}, {money(r.costUsd)}, {count(r.tokens)} tokens, {r.model}
                  {r.skills.length > 0 && `. Using: ${r.skills.join(", ")}`}
                </small>
              </li>
            ))}
          </ul>
          <p>About {money(cost)} so far.</p>
        </>
      )}

      {detail.events.length > 0 && (
        <details className="all">
          <summary>Everything that happened</summary>
          <EventList events={detail.events} />
        </details>
      )}
    </>
  );
}

function Decide({ detail, snapshot, refresh }: { detail: TaskDetail; snapshot: Snapshot; refresh: () => Promise<void> }) {
  const { task } = detail;
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [reason, setReason] = useState("");
  const send = async (command: Record<string, unknown>) => {
    setSent(true);
    const wrong = await tell(command);
    setError(wrong);
    if (wrong) setSent(false);
    await refresh();
  };
  if (sent && !error) return <p role="status">Sent. {snapshot.pending.length ? "The runner picks it up when it is on." : ""}</p>;
  const { approval } = task;
  return (
    <section className="decide" aria-label="Your answer">
      {error && <p role="alert">{error}</p>}
      {approval ? (
        <>
          {approval.reasons.length > 0 && (
            <ul className="dots">
              {approval.reasons.map((r) => (
                <li key={r}>{r}. Look closely.</li>
              ))}
            </ul>
          )}
          <p>
            Your yes is for the version <code>{approval.commit.slice(0, 7)}</code> only. It doesn't change the live site: that part comes with the next milestone. Until then, download the change below.
          </p>
          <label>
            If not, why? <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
          </label>
          <div>
            <button type="button" onClick={() => void send({ kind: "approve", approvalId: approval.id, commit: approval.commit })}>
              Approve
            </button>
            <button type="button" className="quiet" onClick={() => void send({ kind: "reject", approvalId: approval.id, commit: approval.commit, reason })}>
              Say no
            </button>
          </div>
        </>
      ) : (
        <>
          {task.feedback && <pre>{task.feedback}</pre>}
          <button type="button" onClick={() => void send({ kind: "dismiss", taskId: task.id })}>
            Close this task
          </button>
        </>
      )}
    </section>
  );
}

/** A piece of text evidence, fetched when it is opened. */
function Paper({ id, title, passed, patch }: { id: number; title: string; passed: boolean | null; patch?: string }) {
  const [text, setText] = useState<string | null>(null);
  const address = `/api/manager/evidence?id=${id}`;
  return (
    <details
      onToggle={(e) => {
        if (!e.currentTarget.open || text !== null) return;
        fetch(address)
          .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
          .then(setText, () => setText("This can't be loaded right now."));
      }}
    >
      <summary>
        {passed !== null && <span className={passed ? "pass" : "fail"}>{passed ? "✓" : "✗"}</span>} {title}
      </summary>
      {patch && (
        <a href={address} download={patch}>
          Download the change
        </a>
      )}
      <pre>{text ?? "Opening…"}</pre>
    </details>
  );
}
