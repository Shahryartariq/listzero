import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { confirmEmail } from "./helpers";

/** Mission Control at /manager, with the made-up work of server/local.ts. Only one account may open it, so this is one test. */
const SITE = "http://localhost:4173";
const OWNER = "owner@listzero.test";
const PASSWORD = "correct horse battery 42";

test("Mission Control opens for its owner after a second factor, and for nobody else", async ({ page, request, isMobile }) => {
  test.skip(isMobile, "The owner is one account. The phone's width is checked at the end.");

  // A visitor: every page leads to the sign-in, and the site never mentions it.
  await page.goto("/manager/activity");
  await expect(page).toHaveURL(/\/manager\/login$/);
  expect((await request.get("/api/manager/state")).status()).toBe(401);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // On a second try of this test the account is already there.
  const made = await request.post("/api/auth/sign-up/email", { headers: { origin: SITE }, data: { email: OWNER, password: PASSWORD, name: "Sam", username: "mission_owner" } });
  const [mail] = (await (await request.get(`/api/__test/outbox?to=${OWNER}`)).json()) as { text: string }[];
  if (made.ok() && mail) await confirmEmail(request, /https?:\/\/\S+/.exec(mail.text)![0]);

  // The owner's password alone is not enough.
  await page.getByLabel("Email").fill(OWNER);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("alert")).toContainText("needs a second step");
  await page.goto("/manager");
  await expect(page).toHaveURL(/\/manager\/login$/);

  // With a passkey, made in the app like any other.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  await page.goto("/account");
  const passkeys = page.getByRole("region", { name: "Passkeys" });
  await passkeys.getByLabel("Name for a new passkey").fill("Mission key");
  await passkeys.getByRole("button", { name: "Add a passkey" }).click();
  await expect(passkeys.getByText("Mission key").first()).toBeVisible();
  await page.goto("/manager/login");
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page).toHaveURL(/\/manager$/);

  // What needs the owner, and its proof.
  await expect(page.getByRole("heading", { name: "One thing needs you" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Departments" }).getByRole("button")).toHaveCount(7);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "See the proof" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByRole("button", { name: "Put it live" })).toBeVisible();
  await expect(drawer.getByText("The new test fails on the old code")).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();

  // Every other page, for people who can't see it well too.
  const PAGES: Record<string, string> = { Board: "Look for problems in search", Problems: "The Done page could be nicer", Evidence: "Looked at the live site", Budget: "By agent, this month", Activity: "The runner started" };
  for (const [name, text] of Object.entries(PAGES)) {
    await page.getByRole("link", { name }).click();
    await expect(page.getByRole("heading", { name, level: 2 })).toBeVisible();
    await expect(page.getByText(text).first()).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations, name).toEqual([]);
  }
  await page.getByRole("link", { name: "Board" }).click();
  await page.getByLabel("Department").selectOption("Build");
  await expect(page.getByText("Look for problems in search")).toBeHidden();

  // A yes that needs a newer sign-in asks for the passkey and then goes through by itself.
  await page.getByRole("link", { name: "Approvals" }).click();
  const yes = page.getByRole("button", { name: "Put it live" });
  await expect(page.getByText("What could go wrong")).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  let asked = 0;
  await page.route("**/api/manager/command", (route) => (asked++ ? route.continue() : route.fulfill({ status: 403, json: { code: "CHECK_AGAIN", message: "" } })));
  await yes.click();
  await expect(page.getByText("Sent.")).toBeVisible();
  expect(asked).toBe(2);

  await page.setViewportSize({ width: 360, height: 740 });
  for (const path of ["", "/board", "/problems", "/evidence", "/approvals", "/budget", "/activity"]) {
    await page.goto(`/manager${path}`);
    await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
    await expect(page.getByRole("main")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(0);
  }
});
