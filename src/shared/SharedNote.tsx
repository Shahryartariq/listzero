import { pendingChanges, useListProblem, useSharedStatus, useSpace, useSpaceUnsaved } from "./space";

/** Says when a shared list may be out of date, or holds changes the others have not had yet. */
export function SharedNote({ listId }: { listId: string }) {
  const status = useSharedStatus();
  const problem = useListProblem(listId);
  const unsaved = useSpaceUnsaved();
  const space = useSpace();
  if (!space || (status === "ok" && !problem)) return null;
  const waiting = pendingChanges(space).filter((c) => c.listId === listId).length;
  const offline = status === "offline";
  const what =
    waiting === 0
      ? "This list may have changed since."
      : `${waiting === 1 ? "1 change" : `${waiting} changes`} here will be sent when ${offline ? "you’re back online" : "it works again"}.`;
  return (
    <p className="hint" role="status" style={{ marginBottom: "0.75rem" }}>
      {offline ? "You’re offline." : problem ? `This list couldn’t be synced: ${problem}.` : "Couldn’t reach Listzero just now."} {what}
      {unsaved && waiting > 0 && " This browser is out of room to keep them, so leave this page open until then."}
    </p>
  );
}
