import { useState } from "react";
import { useNavigate } from "react-router";
import { useStore } from "../state/store-context";
import { usePageTitle } from "../state/usePageTitle";
import { callShared, requestSharedSync, type SharedInvite } from "./space";

/** What joining a list lets someone do, for the pages that ask. */
export const joiningMeans = (role: "edit" | "view") =>
  `${role === "edit" ? "You’ll be able to add, edit and tick off its tasks." : "You’ll be able to see its tasks."} It stays apart from your own tasks.`;

/** An invite to a shared list, at the list's own address. Join opens the list right here; Decline makes the invite go away. */
export function InviteView({ invite }: { invite: SharedInvite }) {
  const store = useStore();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  usePageTitle(`Invite to ${invite.name}`);

  const answer = async (action: "accept" | "decline") => {
    setBusy(true);
    try {
      await callShared(action, { listId: invite.listId });
      if (action === "accept") return;
      store.notify(`Invite to “${invite.name}” declined.`);
      navigate("/today", { replace: true });
    } catch (error) {
      store.notify(error instanceof Error ? error.message : "That didn’t work. Try again.");
      setBusy(false);
      // Cancelled meanwhile, perhaps: find out what is still waiting.
      requestSharedSync(0);
    }
  };

  return (
    <div className="view">
      <header className="head">
        <h1 className="title">{invite.name}</h1>
      </header>
      <div className="empty">
        <h2 className="empty__title">
          {invite.from || "Someone"} invited you to “{invite.name}”.
        </h2>
        <p>{joiningMeans(invite.role)}</p>
        <div className="empty__actions">
          <button type="button" className="btn" onClick={() => void answer("accept")} disabled={busy}>
            Join list
          </button>
          <button type="button" className="btn btn--quiet" onClick={() => void answer("decline")} disabled={busy}>
            Decline
          </button>
        </div>
      </div>
    </div>
  );
}
