import { expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";

const pad = (n: number) => String(n).padStart(2, "0");

/** A local day relative to today, as the app stores it. */
export function day(offset = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export interface SeedTask {
  title: string;
  due?: string | null;
  time?: string | null;
  priority?: number;
  listId?: string | null;
  notes?: string;
  estimate?: number | null;
  completedAt?: number | null;
  color?: string | null;
  doing?: boolean;
}

/** Puts tasks in storage before the app starts. Runs once, so reloads keep what the test changed. */
export async function seed(page: Page, tasks: SeedTask[], lists: { id: string; name: string }[] = []) {
  const data = {
    version: 1,
    lists: lists.map((l, i) => ({ ...l, color: "moss", createdAt: i + 1 })),
    tasks: tasks.map((t, i) => ({
      id: `seed-${i + 1}`,
      notes: "",
      listId: null,
      due: null,
      time: null,
      priority: 0,
      estimate: null,
      steps: [],
      repeat: null,
      color: null,
      doing: false,
      createdAt: i + 1,
      completedAt: null,
      ...t,
    })),
    settings: { theme: "system", dailyLimit: 5, calm: false },
  };
  await page.addInitScript((json) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("listzero:v1", json);
  }, JSON.stringify(data));
}

export async function addTask(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Add a task" }).fill(text);
  await page.getByRole("button", { name: "Add", exact: true }).click();
}

export const row = (page: Page, title: string) => page.locator("[data-task]", { hasText: title });

/**
 * Waits until no animation or transition has run for a few frames in a row. Contrast checks need this:
 * a colour sampled halfway through a fade belongs to no real state of the page. One look is not
 * enough: a fade can still be waiting to start when the page has only just been drawn.
 */
export async function settled(page: Page) {
  const FRAMES = 6;
  await page.evaluate(() => delete (window as { quietFrames?: number }).quietFrames);
  await page.waitForFunction(
    (frames) => {
      const w = window as { quietFrames?: number };
      const moving = document.getAnimations().some((a) => a.pending || a.playState === "running");
      w.quietFrames = moving ? 0 : (w.quietFrames ?? 0) + 1;
      return w.quietFrames >= frames;
    },
    FRAMES,
    { polling: "raf" },
  );
}

export const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;

/** A day in the current month by its number, e.g. the 10th. Always on the calendar's first screen. */
export function monthDay(n: number): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(n)}`;
}

/** Opens the Display sheet of the view on screen. */
export async function openDisplay(page: Page) {
  await page.getByRole("button", { name: /^Display/ }).click();
  return page.getByRole("dialog", { name: "Display" });
}

/** Picks an option from a Picker. Day choices are named with their date ("Tomorrow Fri 4 Dec"): pass a RegExp. */
export async function choose(page: Page, name: string, option: string | RegExp) {
  await page.getByRole("combobox", { name, exact: true }).click();
  await page.getByRole("option", { name: option, exact: typeof option === "string" ? true : undefined }).click();
}

/**
 * Goes to a screen with its two-key shortcut ("G then S"). Pressed again when nothing happens: a page
 * is on screen a moment before the app listens for keys, and the second key must come within 1.2 seconds.
 */
export async function goWithKeys(page: Page, key: string, url: RegExp) {
  await expect(async () => {
    await page.keyboard.press("g");
    await page.keyboard.press(key);
    await expect(page).toHaveURL(url, { timeout: 1000 });
  }).toPass();
}

/** Opens the link that confirms an email address, and makes sure it did: a test must not go on without it. */
export async function confirmEmail(request: APIRequestContext, link: string) {
  // Where it redirects afterwards does not matter here, only that it is not to an error.
  // A dropped connection is tried again; any other failure stops the test here, where it can be understood.
  const reply = await request.get(link, { maxRedirects: 0, maxRetries: 2 });
  expect(reply.status(), await reply.text()).toBe(302);
  expect(reply.headers().location ?? "").not.toContain("error=");
}

/** Swipes a finger sideways across an element by `dx` pixels, as a touch screen would send it. */
export async function swipe(page: Page, target: Locator, dx: number) {
  const box = await target.boundingBox();
  if (!box) throw new Error("Nothing to swipe");
  const cdp = await page.context().newCDPSession(page);
  const y = box.y + box.height / 2;
  const x = box.x + box.width / 2 - dx / 2;
  const at = (px: number) => [{ x: Math.round(px), y: Math.round(y) }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(x) });
  for (let i = 1; i <= 8; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(x + (dx * i) / 8) });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

/** Rests a finger on an element long enough to select it. */
export async function longPress(page: Page, target: Locator) {
  const box = await target.boundingBox();
  if (!box) throw new Error("Nothing to press");
  const cdp = await page.context().newCDPSession(page);
  const point = [{ x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point });
  await page.waitForTimeout(650);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}
