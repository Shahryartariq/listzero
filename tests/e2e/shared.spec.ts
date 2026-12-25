import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { addTask, confirmEmail, row, settled } from "./helpers";

/**
 * Shared lists, with two people on two devices, against the real API (playwright.config.ts starts it).
 * The phone run would only repeat this on a smaller screen, so it runs once.
 */
test.skip(({ isMobile }) => isMobile, "Two-person flows run once, on desktop.");

const SITE = "http://localhost:4173";
const PASSWORD = "correct horse battery 42";

interface Person {
  email: string;
  username: string;
}

const person = (label: string): Person => {
  const tag = `${Date.now().toString(36)}${randomUUID().slice(0, 6)}`;
  return { email: `${label}-${tag}@listzero.test`, username: `${label}_${tag}` };
};

async function account(request: APIRequestContext, who: Person): Promise<Person> {
  const made = await request.post("/api/auth/sign-up/email", {
    headers: { origin: SITE },
    data: { email: who.email, password: PASSWORD, name: who.username.split("_")[0], username: who.username },
  });
  expect(made.ok(), await made.text()).toBe(true);
  let link = "";
  await expect
    .poll(async () => {
      const mails = (await (await request.get(`/api/__test/outbox?to=${encodeURIComponent(who.email)}`)).json()) as { subject: string; text: string }[];
      link = /https?:\/\/\S+/.exec(mails.filter((m) => /^Confirm your email/.test(m.subject)).at(-1)?.text ?? "")?.[0] ?? "";
      return link;
    })
    .not.toBe("");
  await confirmEmail(request, link);
  return who;
}

/** One person on their own device, signed in. */
async function device(browser: Browser, who: Person): Promise<Page> {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  await page.goto("/sign-in");
  await page.getByLabel("Email or username").fill(who.email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/today$/);
  // The account's own tasks are on screen: before that, a new task would be a guest's.
  await expect(page.getByRole("navigation", { name: "More" }).getByText("In sync")).toBeAttached();
  return page;
}

const shared = (page: Page) => page.getByRole("navigation", { name: "Shared" });

/** Says yes to an invite without the screen, for tests about what comes after. */
async function accept(page: Page, listId: string) {
  const reply = await page.request.post("/api/shared/accept", { headers: { origin: SITE }, data: { listId } });
  expect(reply.ok(), await reply.text()).toBe(true);
}

test("two people share a list: both see its tasks, and it stays out of their own", async ({ browser, request }) => {
  test.setTimeout(120_000);
  const sherry = await account(request, person("sherry"));
  const abdullah = await account(request, person("abdullah"));
  const her = await device(browser, sherry);

  // Sherry makes a shared list and adds the day's work.
  await expect(shared(her)).toContainText("Lists you share with others.");
  await her.getByRole("button", { name: "New shared list" }).click();
  await her.getByLabel("Name").fill("Office");
  await her.getByRole("button", { name: "Create list" }).click();
  await expect(her).toHaveURL(/\/shared\/[0-9a-f-]{36}$/);
  await expect(her.getByRole("heading", { level: 1, name: "Office" })).toBeVisible();
  // The owner's header offers Share.
  await expect(her.getByRole("button", { name: "Share", exact: true })).toBeVisible();
  await addTask(her, "Buy milk");
  await addTask(her, "Fix login bug #urgent");
  // A #word stays in the title here: tasks in a shared list stay in it.
  await expect(row(her, "Fix login bug #urgent")).toBeVisible();
  const listId = /\/shared\/(.+)$/.exec(her.url())![1]!;

  // Her own Today knows nothing about them.
  await her.getByRole("link", { name: /^Today/ }).first().click();
  await expect(row(her, "Buy milk")).toHaveCount(0);

  // She adds Abdullah (the Share dialog comes in the next part; the API is the same).
  const invited = await her.request.post("/api/shared/invite", { headers: { origin: SITE }, data: { listId, email: abdullah.email } });
  expect(invited.ok()).toBe(true);

  // On his device an invite is under Shared. Once he joins, it is the list, with both tasks.
  const his = await device(browser, abdullah);
  await shared(his).getByRole("link", { name: "Office Invite" }).click();
  await expect(his.getByRole("heading", { name: "Sherry invited you to “Office”." })).toBeVisible();
  await expect(row(his, "Buy milk")).toHaveCount(0);
  await his.getByRole("button", { name: "Join list" }).click();
  await expect(shared(his).getByRole("link", { name: /^Office\s?, shared/ })).toBeVisible();
  await expect(his.getByText("You and 1 other")).toBeVisible();
  await expect(row(his, "Buy milk")).toBeVisible({ timeout: 20_000 });
  await his.getByRole("checkbox", { name: "Mark “Buy milk” as done" }).click();
  await addTask(his, "Order lunch");

  // Sherry, looking at the list, sees his changes within seconds.
  await her.goto(`/shared/${listId}`);
  await expect(row(her, "Order lunch")).toBeVisible({ timeout: 20_000 });
  await expect(row(her, "Buy milk")).toHaveCount(0, { timeout: 20_000 });
  await expect(row(his, "Order lunch")).toBeVisible();
});

test("a guest has no Shared section, and a shared link asks them to sign in", async ({ page }) => {
  await page.goto("/today");
  await expect(page.getByRole("navigation", { name: "Shared" })).toHaveCount(0);
  await page.goto("/shared/00000000-0000-0000-0000-000000000000");
  await expect(page.getByRole("heading", { name: "Sign in to see this list." })).toBeVisible();
});

test("sharing like Google Drive: by email, by link, roles, leaving and deleting", async ({ browser, request }) => {
  test.setTimeout(180_000);
  const sherry = await account(request, person("sherry"));
  const abdullah = await account(request, person("abdullah"));
  const visitor = await account(request, person("visitor"));
  const her = await device(browser, sherry);

  // One of her own lists, with a task, moves to Shared when she shares it.
  await her.goto("/inbox");
  await addTask(her, "Book the room #office");
  await her.getByRole("link", { name: /^office/i }).first().click();
  await her.getByRole("button", { name: "Share", exact: true }).click();
  await her.getByRole("dialog", { name: "Share “Office”?" }).getByRole("button", { name: "Move to Shared" }).click();
  await expect(her).toHaveURL(/\/shared\/[0-9a-f-]{36}(\?share)?$/);
  const dialog = her.getByRole("dialog", { name: "Share “Office”" });
  await expect(dialog).toBeVisible();
  await expect(row(her, "Book the room")).toBeVisible();
  await expect(her.getByRole("navigation", { name: "Lists" }).getByRole("link", { name: /office/i })).toHaveCount(0);

  // By email: Abdullah, who can edit.
  await dialog.getByLabel("Add people by email").fill(abdullah.email);
  await dialog.getByRole("button", { name: "Send" }).click();
  await expect(dialog.getByRole("status")).toHaveText(`Invite sent to ${abdullah.email}.`);
  // He is waiting until he answers.
  const waiting = dialog.getByRole("listitem").filter({ hasText: abdullah.email });
  await expect(waiting).toContainText("Invited · Can edit");
  const his = await device(browser, abdullah);
  await his.getByRole("navigation", { name: "Shared" }).getByRole("link", { name: "Office Invite" }).click();
  await his.getByRole("button", { name: "Join list" }).click();
  await expect(row(his, "Book the room")).toBeVisible();

  // By link: anyone with it can view.
  await dialog.getByRole("combobox", { name: "General access" }).click();
  await her.getByRole("option", { name: "Anyone with the link" }).click();
  await expect(dialog.getByText("Anyone signed in with the link can join.")).toBeVisible();
  await dialog.getByRole("combobox", { name: "Role for people with the link" }).click();
  await her.getByRole("option", { name: "Can view" }).click();
  const link = await her.evaluate(async () => {
    const r = await fetch("/api/shared/sync", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cursors: {}, changes: [] }) });
    return ((await r.json()) as { lists: { link: string }[] }).lists[0]!.link;
  });
  await dialog.getByRole("button", { name: "Done" }).click();

  // The visitor opens the link, signs in, and joins as a viewer: no add box.
  const them = await device(browser, visitor);
  await them.goto(new URL(link).pathname);
  await expect(them.getByRole("heading", { name: /shared “Office” with you/ })).toBeVisible();
  await them.getByRole("button", { name: "Join list" }).click();
  await expect(row(them, "Book the room")).toBeVisible();
  await expect(them.getByRole("textbox", { name: /Add a task/ })).toHaveCount(0);

  // Abdullah sees who is in it, and can leave; he stays for now.
  await his.getByRole("button", { name: "You and 2 others" }).click();
  const theirs = his.getByRole("dialog", { name: "Share “Office”" });
  await expect(theirs.getByRole("button", { name: "Leave list" })).toBeVisible();
  await expect(theirs.getByLabel("Add people by email")).toHaveCount(0);
  await theirs.getByRole("button", { name: "Done" }).click();

  // Sherry deletes it for everyone.
  await her.getByRole("button", { name: "Share", exact: true }).click();
  await her.getByRole("dialog", { name: "Share “Office”" }).getByRole("button", { name: "Delete list" }).click();
  await her.getByRole("button", { name: "Delete for everyone" }).click();
  await expect(her).toHaveURL(/\/today$/);
  await his.reload();
  await expect(his.getByRole("heading", { name: "This list isn’t shared with you." })).toBeVisible({ timeout: 20_000 });
});

test("working together: who is on what, taking over, viewers, search and focus", async ({ browser, request }) => {
  test.setTimeout(180_000);
  const sherry = await account(request, person("sherry"));
  const abdullah = await account(request, person("abdullah"));
  const ali = await account(request, person("ali"));
  const her = await device(browser, sherry);

  await her.getByRole("button", { name: "New shared list" }).click();
  await her.getByLabel("Name").fill("Office");
  await her.getByRole("button", { name: "Create list" }).click();
  await expect(her).toHaveURL(/\/shared\/[0-9a-f-]{36}$/);
  const listId = /\/shared\/(.+)$/.exec(her.url())![1]!;
  await addTask(her, "Write report");
  await addTask(her, "Call the bank");
  for (const [who, role] of [[abdullah, "edit"], [ali, "view"]] as const) {
    const sent = await her.request.post("/api/shared/invite", { headers: { origin: SITE }, data: { listId, email: who.email, role } });
    expect(sent.ok()).toBe(true);
  }

  // Abdullah presses Start on the board: it says he's on it, for him and for Sherry.
  const his = await device(browser, abdullah);
  await accept(his, listId);
  await his.goto(`/shared/${listId}`);
  await expect(row(his, "Write report")).toBeVisible({ timeout: 20_000 });
  const board = async (page: Page) => {
    await page.getByRole("button", { name: /^Display/ }).click();
    const sheet = page.getByRole("dialog", { name: "Display" });
    await sheet.getByRole("radio", { name: "Board" }).click();
    await sheet.getByRole("button", { name: "Done", exact: true }).click();
    await expect(sheet).toBeHidden();
  };
  await board(his);
  await his.getByRole("button", { name: "Start “Write report”" }).click();
  await expect(row(his, "Write report")).toContainText("You are on it");
  await her.reload();
  await expect(row(her, "Write report")).toContainText("Abdullah is on it", { timeout: 20_000 });

  // Sherry takes it over, after saying yes.
  await board(her);
  await her.getByRole("button", { name: "Take over “Write report” from Abdullah" }).click();
  const ask = her.getByRole("dialog", { name: "Take over from Abdullah?" });
  await ask.getByRole("button", { name: "Take over" }).click();
  await expect(row(her, "Write report")).toContainText("You are on it");
  await expect(her.getByRole("button", { name: /^Take over/ })).toHaveCount(0);
  await expect(row(his, "Write report")).toContainText("Sherry is on it", { timeout: 20_000 });

  // Anyone who can edit can tick it off; the card says who did.
  await his.getByRole("checkbox", { name: "Mark “Call the bank” as done" }).click();
  await expect(row(his, "Call the bank")).toContainText("Done by you");
  await expect(row(her, "Call the bank")).toContainText("Done by Abdullah", { timeout: 20_000 });

  // Ali can only look: no add box, no ticking, and the task opens as text with nothing to change.
  const theirs = await device(browser, ali);
  await accept(theirs, listId);
  await theirs.goto(`/shared/${listId}`);
  await expect(row(theirs, "Write report")).toContainText("Sherry is on it", { timeout: 20_000 });
  await expect(theirs.getByRole("textbox", { name: "Add a task" })).toHaveCount(0);
  await expect(theirs.getByRole("checkbox", { name: "Mark “Write report” as done" })).toBeDisabled();
  await row(theirs, "Write report").getByRole("button", { name: /Write report/ }).first().click();
  const view = theirs.getByRole("dialog", { name: "Task" });
  await expect(view.getByText("Sherry is on it")).toBeVisible();
  await expect(view.getByText("You can view this list, not change it.")).toBeVisible();
  await expect(view.getByRole("textbox", { name: "Task name" })).toBeDisabled();
  await expect(view.getByRole("button", { name: "Delete" })).toHaveCount(0);
  await expect(view.getByRole("button", { name: "Focus on this" })).toHaveCount(0);
  await expect(view.getByRole("button", { name: "Save" })).toHaveCount(0);
  await theirs.keyboard.press("Escape");
  await expect(view).toBeHidden();

  // Search finds shared tasks, under their own heading; opening one goes to its list.
  await her.goto("/search?q=report");
  await expect(her.getByRole("heading", { name: "In shared lists" })).toBeVisible();
  await expect(her.getByText("1 task found.")).toBeVisible();
  await row(her, "Write report").getByRole("button", { name: /Write report/ }).first().click();
  await expect(her).toHaveURL(new RegExp(`/shared/${listId}\\?task=`));
  const sheet = her.getByRole("dialog", { name: "Task" });
  await expect(sheet.getByText("You are on it")).toBeVisible();

  // Focus works on this one task, and finishing it goes back to the list.
  await sheet.getByRole("button", { name: "Focus on this" }).click();
  await expect(her).toHaveURL(/\/focus\?shared=/);
  await expect(her.getByText("From “Office”")).toBeVisible();
  await her.getByRole("button", { name: "Done", exact: true }).click();
  await expect(her).toHaveURL(new RegExp(`/shared/${listId}$`));
  await expect(row(her, "Write report")).toContainText("Done by you");
  // Her own Today queue never had it.
  await her.goto("/focus");
  await expect(her.getByRole("heading", { name: "Nothing to focus on." })).toBeVisible();
});


test("a join link says which problem it has: offline can be tried again, a dead link can't", async ({ browser, request }) => {
  const sherry = await account(request, person("sherry"));
  const abdullah = await account(request, person("abdullah"));
  const her = await device(browser, sherry);
  const made = await her.request.post("/api/shared/create", { headers: { origin: SITE }, data: { name: "Office", color: "blue" } });
  const { listId } = (await made.json()) as { listId: string };
  await her.request.post("/api/shared/update", { headers: { origin: SITE }, data: { listId, access: "link" } });
  const lists = (await (await her.request.post("/api/shared/sync", { headers: { origin: SITE }, data: { cursors: {}, changes: [] } })).json()) as {
    lists: { link: string }[];
  };
  const path = new URL(lists.lists[0]!.link).pathname;

  const his = await device(browser, abdullah);
  // Signed in: never asked to sign in while the page finds that out.
  await his.goto(path);
  await expect(his.getByRole("heading", { name: /shared “Office” with you/ })).toBeVisible();
  await expect(his.getByRole("heading", { name: "Sign in to join this list." })).toHaveCount(0);

  // The connection drops just as the link is checked.
  await his.route("**/api/shared/peek", (route) => route.abort("internetdisconnected"));
  await his.goto(path);
  await expect(his.getByRole("heading", { name: "You’re offline. Try again when you’re connected." })).toBeVisible();
  await his.unroute("**/api/shared/peek");
  await his.getByRole("button", { name: "Try again" }).click();
  await expect(his.getByRole("heading", { name: /shared “Office” with you/ })).toBeVisible();

  await his.goto("/join/not-a-real-link-at-all-000000");
  await expect(his.getByRole("heading", { name: "This link doesn’t work anymore. Ask for a new one." })).toBeVisible();
  await expect(his.getByRole("button", { name: "Try again" })).toHaveCount(0);
});

async function expectNoViolations(page: Page) {
  await settled(page);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
}

test("a link opened signed out goes through sign-in and back; offline changes wait; the pages pass WCAG checks", async ({
  browser,
  request,
}) => {
  test.setTimeout(180_000);
  const sherry = await account(request, person("sherry"));
  const abdullah = await account(request, person("abdullah"));
  const her = await device(browser, sherry);

  await her.getByRole("button", { name: "New shared list" }).click();
  await her.getByLabel("Name").fill("Office");
  await her.getByRole("button", { name: "Create list" }).click();
  await expect(her).toHaveURL(/\/shared\/[0-9a-f-]{36}$/);
  const listId = /\/shared\/(.+)$/.exec(her.url())![1]!;
  await addTask(her, "Water the plants");
  await expect(row(her, "Water the plants")).toBeVisible();
  await expectNoViolations(her);

  // Anyone with the link can edit. The dialog passes the checks with people and a link in it.
  await her.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = her.getByRole("dialog", { name: "Share “Office”" });
  await dialog.getByRole("combobox", { name: "General access" }).click();
  await her.getByRole("option", { name: "Anyone with the link" }).click();
  await expect(dialog.getByText("Anyone signed in with the link can join.")).toBeVisible();
  await dialog.getByLabel("Add people by email").fill("someone-new@listzero.test");
  await dialog.getByRole("button", { name: "Send" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Invite sent to someone-new@listzero.test.");
  await expectNoViolations(her);
  const link = await her.evaluate(async () => {
    const r = await fetch("/api/shared/sync", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cursors: {}, changes: [] }) });
    return ((await r.json()) as { lists: { link: string }[] }).lists[0]!.link;
  });
  await dialog.getByRole("button", { name: "Done" }).click();

  // Abdullah opens it before signing in: he is asked to, and comes back to the link after.
  const context = await browser.newContext({ serviceWorkers: "block" });
  const his = await context.newPage();
  await his.goto(new URL(link).pathname);
  await expect(his.getByRole("heading", { name: "Sign in to join this list." })).toBeVisible();
  await expectNoViolations(his);
  await his.getByRole("main").getByRole("link", { name: "Sign in" }).click();
  await his.getByLabel("Email or username").fill(abdullah.email);
  await his.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await his.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(his.getByRole("heading", { name: /shared “Office” with you/ })).toBeVisible();
  await expectNoViolations(his);
  await his.getByRole("button", { name: "Join list" }).click();
  await expect(his).toHaveURL(new RegExp(`/shared/${listId}$`));
  await expect(row(his, "Water the plants")).toBeVisible();

  // Offline, his changes wait on his device, and go out when he is back.
  await context.setOffline(true);
  await his.getByRole("checkbox", { name: "Mark “Water the plants” as done" }).click();
  await addTask(his, "Buy printer paper");
  await expect(row(his, "Buy printer paper")).toBeVisible();
  await her.waitForTimeout(12_000);
  await expect(row(her, "Water the plants")).toBeVisible();
  await expect(row(her, "Buy printer paper")).toHaveCount(0);
  await context.setOffline(false);
  await his.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(row(her, "Buy printer paper")).toBeVisible({ timeout: 20_000 });
  await expect(row(her, "Water the plants")).toHaveCount(0, { timeout: 20_000 });

  // Who is on what passes the checks too, on the board in the dark.
  await her.emulateMedia({ colorScheme: "dark" });
  await her.getByRole("button", { name: /^Display/ }).click();
  const display = her.getByRole("dialog", { name: "Display" });
  await display.getByRole("radio", { name: "Board" }).click();
  await display.getByRole("button", { name: "Done", exact: true }).click();
  await her.getByRole("button", { name: "Start “Buy printer paper”" }).click();
  await expect(row(her, "Buy printer paper")).toContainText("You are on it");
  await expectNoViolations(her);
});


/** Waits until the server has this many tasks of a shared list. */
async function sent(page: Page, listId: string, tasks: number) {
  await expect.poll(async () => {
    const reply = await page.request.post("/api/shared/sync", { headers: { origin: SITE }, data: { cursors: {}, changes: [] } });
    return ((await reply.json()) as { items: Record<string, { changes: unknown[] }> }).items[listId]!.changes.length;
  }).toBe(tasks);
}

/** A shared list called Office with two tasks the server has, made through the API, and its id. */
async function office(page: Page): Promise<string> {
  const post = (path: string, data: unknown) => page.request.post(`/api/shared/${path}`, { headers: { origin: SITE }, data });
  const made = (await (await post("create", { name: "Office", color: "blue" })).json()) as { listId: string };
  await page.goto(`/shared/${made.listId}`);
  await addTask(page, "Write report tomorrow");
  await addTask(page, "Call the bank tomorrow");
  await sent(page, made.listId, 2);
  return made.listId;
}

test("the invite email opened signed out leads to the invite after signing in, and joining opens the list", async ({ browser, request }) => {
  const sherry = await account(request, person("sherry"));
  const abdullah = await account(request, person("abdullah"));
  const her = await device(browser, sherry);
  const listId = await office(her);
  await her.request.post("/api/shared/invite", { headers: { origin: SITE }, data: { listId, email: abdullah.email } });
  const mails = (await (await request.get(`/api/__test/outbox?to=${encodeURIComponent(abdullah.email)}`)).json()) as { text: string }[];
  const link = /https?:\/\/\S+/.exec(mails.at(-1)!.text)![0];

  const his = await (await browser.newContext({ serviceWorkers: "block" })).newPage();
  await his.goto(new URL(link).pathname);
  await his.getByRole("main").getByRole("link", { name: "Sign in" }).click();
  await his.getByLabel("Email or username").fill(abdullah.email);
  await his.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await his.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(his).toHaveURL(new RegExp(`/shared/${listId}$`));
  await expect(his.getByRole("heading", { name: "Sherry invited you to “Office”." })).toBeVisible();
  await his.getByRole("button", { name: "Join list" }).click();
  await expect(row(his, "Write report")).toBeVisible();
});

test("an invite can be declined, shows on a phone and in the narrow sidebar, and passes WCAG checks", async ({ browser, request }) => {
  const sherry = await account(request, person("sherry"));
  const abdullah = await account(request, person("abdullah"));
  const her = await device(browser, sherry);
  const listId = await office(her);
  const invite = () => her.request.post("/api/shared/invite", { headers: { origin: SITE }, data: { listId, email: abdullah.email, role: "view" } });
  await invite();

  const his = await device(browser, abdullah);
  const link = shared(his).getByRole("link", { name: "Office Invite" });
  await expect(link).toBeVisible();
  await his.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(link).toBeVisible();
  await expectNoViolations(his);
  await link.click();
  await expect(his.getByText("You’ll be able to see its tasks.")).toBeVisible();
  await expectNoViolations(his);

  // On a phone the Menu tab says something is waiting.
  await his.setViewportSize({ width: 390, height: 844 });
  await his.getByRole("link", { name: /^Menu\s?, 1 invite$/ }).click();
  await his.getByRole("main").getByRole("link", { name: "Office Invite" }).click();
  await expectNoViolations(his);

  // Offline, the answer doesn't go through and the invite stays.
  await his.route("**/api/shared/decline", (route) => route.abort("internetdisconnected"));
  await his.getByRole("button", { name: "Decline" }).click();
  await expect(his.getByText("You're offline. Try again when you're connected.")).toBeVisible();
  await his.unroute("**/api/shared/decline");
  await his.getByRole("button", { name: "Decline" }).click();
  await expect(his).toHaveURL(/\/today$/);
  await expect(his.getByText("Invite to “Office” declined.")).toBeVisible();
  await expect(his.getByRole("link", { name: "Menu", exact: true })).toBeVisible();

  // The owner no longer sees them waiting, and the list's address says it isn't theirs.
  await her.reload();
  await her.getByRole("button", { name: "Share", exact: true }).click();
  await expect(her.getByRole("dialog", { name: "Share “Office”" }).getByText(sherry.email)).toBeVisible();
  await expect(her.getByRole("dialog", { name: "Share “Office”" }).getByText(abdullah.email)).toHaveCount(0);
  await his.goto(`/shared/${listId}`);
  await expect(his.getByRole("heading", { name: "This list isn’t shared with you." })).toBeVisible();
});

test("opened without a connection, a shared list shows the copy kept here and says what waits", async ({ browser, request }) => {
  const her = await device(browser, await account(request, person("sherry")));
  await office(her);
  await her.route("**/api/**", (route) => route.abort("internetdisconnected"));
  await her.reload();
  await expect(row(her, "Write report")).toBeVisible();
  await expect(shared(her).getByRole("link", { name: /Office/ })).toBeVisible();
  await expect(her.getByText(/This list may have changed since\./)).toBeVisible();
  await addTask(her, "Added offline");
  await expect(her.getByText(/1 change here will be sent when/)).toBeVisible();

  await her.unroute("**/api/**");
  await her.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(her.getByText(/here will be sent when/)).toHaveCount(0, { timeout: 20_000 });
  await expect(row(her, "Added offline")).toBeVisible();
});

test("a viewer has nothing to press in the table and the calendar", async ({ browser, request }) => {
  const her = await device(browser, await account(request, person("sherry")));
  const ali = await account(request, person("ali"));
  const listId = await office(her);
  await her.request.post("/api/shared/invite", { headers: { origin: SITE }, data: { listId, email: ali.email, role: "view" } });

  const theirs = await device(browser, ali);
  await accept(theirs, listId);
  await theirs.goto(`/shared/${listId}`);
  const layout = async (name: string) => {
    await theirs.getByRole("button", { name: /^Display/ }).click();
    const sheet = theirs.getByRole("dialog", { name: "Display" });
    await sheet.getByRole("radio", { name }).click();
    await sheet.getByRole("button", { name: "Done", exact: true }).click();
    await expect(sheet).toBeHidden();
  };
  await layout("Table");
  await expect(theirs.getByRole("checkbox", { name: "Mark “Write report” as done" })).toBeDisabled();
  await layout("Calendar");
  await expect(theirs.locator(".cal__grid")).toBeVisible();
  await expect(theirs.getByRole("textbox", { name: /^Add a task on/ })).toHaveCount(0);
  await expect(theirs.locator(".cal [draggable=true]")).toHaveCount(0);
});

test("finished tasks in a shared list can be found, brought back and cleared", async ({ browser, request }) => {
  const her = await device(browser, await account(request, person("sherry")));
  await office(her);
  await expect(her.getByRole("button", { name: /finished/ })).toHaveCount(0);
  await her.getByRole("checkbox", { name: "Mark “Write report” as done" }).click();
  await her.getByRole("checkbox", { name: "Mark “Call the bank” as done" }).click();
  await her.getByRole("button", { name: "Show finished (2)" }).click();
  await expect(row(her, "Write report")).toContainText("Done by you");
  await expectNoViolations(her);

  await her.getByRole("checkbox", { name: "Mark “Write report” as not done" }).click();
  await expect(her.getByRole("checkbox", { name: "Mark “Write report” as done" })).toBeVisible();

  await her.getByRole("button", { name: "Clear finished" }).click();
  await her.getByRole("dialog", { name: "Clear finished tasks?" }).getByRole("button", { name: "Clear finished" }).click();
  await expect(row(her, "Call the bank")).toHaveCount(0);
  await expect(her.getByRole("button", { name: /finished/ })).toHaveCount(0);
  await expect(row(her, "Write report")).toBeVisible();
});

test("two tabs with the same list keep each other's offline changes, and signing out says what was not sent", async ({ browser, request }) => {
  const one = await device(browser, await account(request, person("sherry")));
  const listId = await office(one);
  const two = await one.context().newPage();
  await two.goto(`/shared/${listId}`);
  await expect(row(two, "Write report")).toBeVisible();

  await one.context().route("**/api/shared/**", (route) => route.abort("internetdisconnected"));
  await addTask(one, "From the first tab");
  await expect(row(two, "From the first tab")).toBeVisible();
  await addTask(two, "From the second tab");
  await expect(row(one, "From the second tab")).toBeVisible();
  const kept = await one.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("listzero:shared:"))!;
    return (JSON.parse(localStorage.getItem(key)!) as { tasks: { title: string }[] }).tasks.map((t) => t.title);
  });
  expect(kept).toEqual(expect.arrayContaining(["From the first tab", "From the second tab"]));

  await one.getByRole("link", { name: /sherry/ }).first().click();
  await one.getByRole("main").getByRole("button", { name: "Sign out", exact: true }).click();
  const sheet = one.getByRole("dialog", { name: "Sign out" });
  await expect(sheet.getByText("2 changes to your shared lists have not been sent.")).toBeVisible();
  await sheet.getByRole("button", { name: "Cancel" }).click();

  await one.context().unroute("**/api/shared/**");
  await one.goto(`/shared/${listId}`);
  await sent(one, listId, 4);
});

test("a list being shared can still be used: nothing typed meanwhile is lost", async ({ browser, request }) => {
  test.setTimeout(120_000);
  const her = await device(browser, await account(request, person("sherry")));
  await her.goto("/inbox");
  await addTask(her, "Book the room #office");
  await addTask(her, "Order lunch #office");
  await her.getByRole("link", { name: /^office/i }).first().click();

  // The request takes a while, as on a slow connection.
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await her.route("**/api/shared/create", async (route) => {
    await held;
    await route.continue();
  });
  await her.getByRole("button", { name: "Share", exact: true }).click();
  await her.getByRole("dialog", { name: "Share “Office”?" }).getByRole("button", { name: "Move to Shared" }).click();
  await addTask(her, "Send the invites");
  await expect(row(her, "Send the invites")).toBeVisible();
  await her.getByRole("checkbox", { name: "Mark “Order lunch” as done" }).click();
  release();

  await expect(her).toHaveURL(/\/shared\/[0-9a-f-]{36}(\?share)?$/);
  await her.keyboard.press("Escape");
  await expect(row(her, "Send the invites")).toBeVisible();
  await expect(row(her, "Book the room")).toBeVisible();
  // And the server has it: a new device sees the same.
  await expect
    .poll(async () => {
      const reply = await her.request.post("/api/shared/sync", { headers: { origin: SITE }, data: { cursors: {}, changes: [] } });
      const { items } = (await reply.json()) as { items: Record<string, { changes: { data: { title: string; completedAt: number | null } | null }[] }> };
      return Object.values(items).flatMap((i) => i.changes.map((c) => `${c.data?.title} ${c.data?.completedAt ? "done" : "open"}`)).sort();
    })
    .toEqual(["Book the room open", "Order lunch done", "Send the invites open"]);
});

test("a list just shared keeps its tasks on screen when the connection drops", async ({ browser, request }) => {
  const her = await device(browser, await account(request, person("sherry")));
  await her.goto("/inbox");
  await addTask(her, "Book the room #office");
  await addTask(her, "Order lunch #office");
  await her.getByRole("link", { name: /^office/i }).first().click();

  // The list is made, and nothing gets through after that.
  await her.route("**/api/shared/sync", (route) => route.abort());
  await her.getByRole("button", { name: "Share", exact: true }).click();
  await her.getByRole("dialog", { name: "Share “Office”?" }).getByRole("button", { name: "Move to Shared" }).click();
  await expect(her).toHaveURL(/\/shared\/[0-9a-f-]{36}(\?share)?$/);
  await her.keyboard.press("Escape");
  await expect(row(her, "Book the room")).toBeVisible();
  await expect(row(her, "Order lunch")).toBeVisible();

  // Also after opening the app again.
  await her.reload();
  await expect(row(her, "Book the room")).toBeVisible();
  await expect(row(her, "Order lunch")).toBeVisible();
});
