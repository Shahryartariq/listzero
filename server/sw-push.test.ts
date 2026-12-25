// @vitest-environment node
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const ORIGIN = "https://listzero.test";

/** A window as the browser gives it to a service worker: one it does not control refuses to be moved. */
function fakeWindow(controlled: boolean) {
  const w = {
    controlled,
    url: `${ORIGIN}/inbox`,
    focused: false,
    focus: async () => void (w.focused = true),
    navigate: async (url: string) => {
      if (!controlled) throw new TypeError("This service worker is not the client's active service worker.");
      w.url = url;
    },
  };
  return w;
}

/** Runs public/sw-push.js with these windows open and clicks a reminder. Returns the addresses opened in new windows. */
async function click(windows: ReturnType<typeof fakeWindow>[], url: string) {
  const handlers: Record<string, (event: unknown) => void> = {};
  const opened: string[] = [];
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, handler: (event: unknown) => void) => (handlers[type] = handler),
    clients: {
      matchAll: async (o: { includeUncontrolled?: boolean }) => windows.filter((w) => w.controlled || o.includeUncontrolled),
      openWindow: async (address: string) => void opened.push(address),
    },
  };
  runInNewContext(readFileSync("public/sw-push.js", "utf8"), { self, URL });
  let work: Promise<unknown> = Promise.resolve();
  handlers.notificationclick!({ notification: { data: { url }, close: () => undefined }, waitUntil: (p: Promise<unknown>) => (work = p) });
  await work;
  return opened;
}

describe("clicking a reminder", () => {
  it("opens the task in the window that is already open", async () => {
    const open = fakeWindow(true);
    expect(await click([open], "/today?task=a")).toEqual([]);
    expect(open).toMatchObject({ focused: true, url: `${ORIGIN}/today?task=a` });
  });

  it("opens a new window when there is none, or only one it cannot move", async () => {
    expect(await click([], "/today?task=a")).toEqual([`${ORIGIN}/today?task=a`]);
    expect(await click([fakeWindow(false)], "/today?task=a")).toEqual([`${ORIGIN}/today?task=a`]);
  });

  it("never opens another site", async () => {
    expect(await click([], "https://elsewhere.test/")).toEqual([]);
  });
});
