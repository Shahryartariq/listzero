/** Signing in to Mission Control. A passkey, or a password and a code: anything less doesn't open it (server/manager.ts). */
import "./login.css";
import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient } from "better-auth/client";
import { twoFactorClient } from "better-auth/client/plugins";

const client = createAuthClient({ plugins: [twoFactorClient(), passkeyClient()] });
const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const message = find("message");
const password = find<HTMLFormElement>("password");
const code = find<HTMLFormElement>("code");
const field = (form: HTMLFormElement, name: string) => form.elements.namedItem(name) as HTMLInputElement;

/** Runs one step with the buttons off. A step returns what went wrong, or nothing. */
async function step(work: () => Promise<string | undefined>) {
  const buttons = document.querySelectorAll("button");
  buttons.forEach((b) => (b.disabled = true));
  message.textContent = "";
  try {
    message.textContent = (await work()) ?? "";
  } catch {
    message.textContent = "Listzero can't be reached. Check your connection and try again.";
  }
  buttons.forEach((b) => (b.disabled = false));
}

// "again" is a yes that needed a newer sign-in (live.ts). It goes back to where that yes was.
const enter = () => window.location.assign(window.location.search === "?again" ? "/manager/approvals" : "/manager");
const tooMany = "Too many tries. Wait a minute, then try again.";

find("passkey").addEventListener("click", () =>
  step(async () => {
    const { error } = await client.signIn.passkey();
    if (!error) return void enter();
    if (error.status === 429) return tooMany;
    return "The passkey didn't work. Try again, or use your password and a code.";
  }),
);

password.addEventListener("submit", (event) => {
  event.preventDefault();
  void step(async () => {
    const { data, error } = await client.signIn.email({ email: field(password, "email").value, password: field(password, "password").value });
    if (error) return error.status === 429 ? tooMany : "That email and password don't match.";
    if (!(data as { twoFactorRedirect?: boolean }).twoFactorRedirect)
      return "Mission Control needs a second step. In Listzero, open Account and add a passkey or two-factor codes. Then sign in here again.";
    password.hidden = true;
    code.hidden = false;
    field(code, "code").focus();
  });
});

code.addEventListener("submit", (event) => {
  event.preventDefault();
  void step(async () => {
    const { error } = await client.twoFactor.verifyTotp({ code: field(code, "code").value.trim() });
    if (!error) return void enter();
    field(code, "code").select();
    return error.status === 429 ? tooMany : "That code isn't right. Use the newest one.";
  });
});
