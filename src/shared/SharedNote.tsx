import { pendingChanges, useSharedStatus, useSpace } from "./space";

/** Says when a shared list may be out of date, or holds changes the others have not had yet. */
export function SharedNote({ listId }: { listId: string }) {
  const status = useSharedStatus();
  const space = useSpace();
  if (status === "ok" || !space) return null;
  const waiting = pendingChanges(space).filter((c) => c.listId === listId).length;
  const what =
    waiting > 0
      ? `${waiting === 1 ? "1 change" : `${waiting} changes`} here will be sent when ${status === "offline" ? "you’re back online" : "it works again"}.`
      : "This list may have changed since.";
  return (
    <p className="hint" role="status" style={{ marginBottom: "0.75rem" }}>
      {status === "offline" ? "You’re offline." : "Couldn’t reach Listzero just now."} {what}
    </p>
  );
}
