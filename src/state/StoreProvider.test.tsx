import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { StoreProvider } from "./StoreProvider";
import { useStore, type Store } from "./store-context";

/** The store as the app's screens and the sync get it. */
function open(): () => Store {
  let latest: Store | null = null;
  function Reader() {
    latest = useStore();
    return null;
  }
  render(
    <StoreProvider>
      <Reader />
    </StoreProvider>,
  );
  return () => latest!;
}

const titles = (key: string) =>
  ((JSON.parse(localStorage.getItem(key) ?? "{}") as { tasks?: { title: string }[] }).tasks ?? []).map((t) => t.title);

/** Changes that follow quickly are written together; leaving the page writes them now. */
const saved = () => act(() => void window.dispatchEvent(new Event("pagehide")));

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("a change made at the moment something else puts tasks in place", () => {
  it("keeps a guest's task when the app learns in the same moment who is signed in", () => {
    const store = open();
    act(() => {
      store().addFromText(["Book the room"]);
      store().switchWorkspace({ kind: "account", userId: "ana" });
    });
    // It stays the guest's, where the question about bringing guest tasks along finds it.
    expect(titles("listzero:v1")).toEqual(["Book the room"]);
    expect(store().data.tasks).toEqual([]);
    expect(titles("listzero:account:ana")).toEqual([]);
  });

  it("keeps an account's task when signing out follows at once", () => {
    const store = open();
    act(() => store().switchWorkspace({ kind: "account", userId: "ana" }));
    act(() => void store().addFromText(["First"]));
    saved();
    act(() => {
      store().addFromText(["Second"]);
      store().switchWorkspace({ kind: "guest" });
    });
    expect(titles("listzero:account:ana")).toEqual(["First", "Second"]);
    expect(store().data.tasks).toEqual([]);
  });

  it("does not bring back an account's copy that signing out has removed", () => {
    const store = open();
    act(() => store().switchWorkspace({ kind: "account", userId: "ana" }));
    act(() => void store().addFromText(["First"]));
    saved();
    act(() => {
      store().addFromText(["Second"]);
      localStorage.removeItem("listzero:account:ana");
      store().switchWorkspace({ kind: "guest" });
    });
    expect(localStorage.getItem("listzero:account:ana")).toBeNull();
  });

  it("shows a new task to a sync that reads and writes before the screen has caught up", () => {
    const store = open();
    act(() => {
      store().addFromText(["Book the room"]);
      const now = store().read();
      store().load({ ...now, tasks: [...now.tasks, { ...now.tasks[0]!, id: "from-server", title: "From the server" }] });
    });
    expect(store().data.tasks.map((t) => t.title)).toEqual(["Book the room", "From the server"]);
  });
});
