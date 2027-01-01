/** The owner's answer to one thing that waits for them. Used in the drawer and on the Approvals page. */
import { useId, useState } from "react";
import { AGAIN, tell } from "./live";
import type { Snapshot, TaskDetail, TaskLine } from "./types";

interface Props {
  task: TaskLine;
  feedback?: string | null;
  note: TaskDetail["release"];
  snapshot: Snapshot;
  refresh: () => Promise<void>;
}

export function Decide({ task, feedback, note, snapshot, refresh }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [reason, setReason] = useState("");
  const [agreed, setAgreed] = useState<string[]>([]);
  const why = useId();

  const send = async (command: Record<string, unknown>) => {
    setSending(true);
    const wrong = await tell(command);
    setError(wrong);
    setSent(!wrong);
    setSending(false);
    await refresh();
  };
  if (sent) return <p role="status">Sent. {snapshot.pending.length ? "The runner picks it up when it is on." : ""}</p>;

  const { approval } = task;
  const live = snapshot.runner?.canRelease === true;
  const problem = error && (
    <p role="alert">
      {error} {error === AGAIN && <a href="/manager/login?again">Use your password and a code</a>}
    </p>
  );
  if (!approval)
    return (
      <section className="decide" aria-label="Your answer">
        {problem}
        {feedback && <pre>{feedback}</pre>}
        <button type="button" disabled={sending} onClick={() => void send({ kind: "dismiss", taskId: task.id })}>
          Close this task
        </button>
      </section>
    );

  const about = { approvalId: approval.id, commit: approval.commit };
  const ready = approval.reasons.every((r) => agreed.includes(r));
  return (
    <section className="decide" aria-label="Your answer">
      {note && (
        <dl>
          <dt>What people notice</dt>
          <dd>{note.changes}</dd>
          <dt>What could go wrong</dt>
          <dd>{note.risk}</dd>
          <dt>How to undo it</dt>
          <dd>{note.undo}</dd>
        </dl>
      )}
      {approval.reasons.map((r) => (
        <label key={r} className="agree">
          <input type="checkbox" checked={agreed.includes(r)} onChange={(e) => setAgreed(e.target.checked ? [...agreed, r] : agreed.filter((a) => a !== r))} />
          <span>{r}. I looked at this part.</span>
        </label>
      ))}
      <p>
        {live ? "Your yes merges it and puts it on the live site. " : "The runner has no GitHub token, so your yes is only recorded. "}
        It is for version <code>{approval.commit.slice(0, 7)}</code> only.
      </p>
      {problem}
      <button type="button" disabled={sending || !ready} onClick={() => void send({ kind: "approve", ...about, agreed })}>
        {live ? "Put it live" : "Approve"}
      </button>
      <label htmlFor={why}>Or say what you want instead</label>
      <input id={why} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
      <div>
        <button type="button" className="quiet" disabled={sending || !reason.trim()} onClick={() => void send({ kind: "change", ...about, reason })}>
          Do it again
        </button>
        <button type="button" className="quiet" disabled={sending} onClick={() => void send({ kind: "reject", ...about, reason })}>
          No, drop it
        </button>
      </div>
    </section>
  );
}
