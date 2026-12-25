/**
 * Email: what Listzero sends (verify your address, reset your password, confirm deleting your
 * account) and how it is delivered. In production that is an SMTP account: Gmail with an app
 * password by default, or a service such as Resend that may send for your own domain. Anywhere
 * else, mail is kept in memory and printed, so every flow can be tried without sending anything.
 */
import nodemailer from "nodemailer";
import type { ServerConfig } from "./env";

export interface Mail {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export type Mailer = (mail: Mail) => Promise<void>;

type Settings = Pick<ServerConfig, "emailFrom" | "supportEmail"> & { smtp: NonNullable<ServerConfig["smtp"]> };

const connect = (smtp: Settings["smtp"]) =>
  nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.port === 465,
    auth: { user: smtp.user, pass: smtp.password },
  });

/** The sender may be an address nobody reads, so replies go to the support address when there is one. */
export function smtpMailer(
  { smtp, emailFrom, supportEmail }: Settings,
  transport: Pick<ReturnType<typeof connect>, "sendMail"> = connect(smtp),
): Mailer {
  const sender = { from: emailFrom, ...(supportEmail ? { replyTo: supportEmail } : {}) };
  return async (mail) => {
    try {
      await transport.sendMail({ ...sender, ...mail });
    } catch (error) {
      // Never log the message itself: it carries a sign-in link.
      console.error(`[email] could not send "${mail.subject}":`, error instanceof Error ? error.message : error);
      throw new Error("Could not send email. Please try again.", { cause: error });
    }
  };
}

/** Keeps mail in memory (newest last) and optionally prints it. For local runs and tests only. */
export function outboxMailer(outbox: Mail[], print: boolean): Mailer {
  return async (mail) => {
    outbox.push(mail);
    if (outbox.length > 500) outbox.shift();
    if (print) console.info(`\n[email] To: ${mail.to}\n[email] Subject: ${mail.subject}\n${mail.text}\n`);
  };
}

/** Production with no SMTP account: nothing can be sent, and the log says why. */
export const noMailer: Mailer = async (mail) => {
  console.error(`[email] SMTP_USER and SMTP_PASSWORD are not set; "${mail.subject}" was not sent.`);
};

const escape = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

interface Parts {
  heading: string;
  body: string;
  action: string;
  url: string;
  footer: string;
}

function layout({ heading, body, action, url, footer }: Parts): Pick<Mail, "html" | "text"> {
  const link = escape(url);
  // Light by default. Mail apps that honour prefers-color-scheme (Apple Mail, iOS Mail, Outlook for
  // Mac) get the app's dark colours; Gmail applies its own dark mode either way.
  const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<style>
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  @media (prefers-color-scheme: dark) {
    .lz-page { background: #141c1b !important; }
    .lz-card { background: #1d2827 !important; }
    .lz-ink { color: #eef0e8 !important; }
    .lz-body { color: #c9d0cb !important; }
    .lz-muted, .lz-muted a { color: #a3aeab !important; }
    .lz-button { background: #eef0e8 !important; color: #1c2a29 !important; }
  }
</style>
</head><body class="lz-page" style="margin:0;background:#f1f2ec;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1c2a29">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="lz-page" style="padding:32px 16px;background:#f1f2ec">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="lz-card" style="max-width:480px;background:#fbfbf7;border-radius:20px;padding:32px">
        <tr><td class="lz-ink" style="font-size:15px;font-weight:700;color:#1c2a29"><span style="display:inline-block;width:12px;height:12px;border-radius:50%;background:#f2cf4a;margin-right:8px"></span>Listzero</td></tr>
        <tr><td class="lz-ink" style="padding-top:18px;font-size:22px;font-weight:700;line-height:1.3;color:#1c2a29">${escape(heading)}</td></tr>
        <tr><td class="lz-body" style="padding-top:12px;font-size:16px;line-height:1.6;color:#33403f">${escape(body)}</td></tr>
        <tr><td style="padding-top:24px">
          <a href="${link}" class="lz-button" style="display:inline-block;background:#1c2a29;color:#f1f2ec;text-decoration:none;padding:13px 22px;border-radius:999px;font-size:16px;font-weight:600">${escape(action)}</a>
        </td></tr>
        <tr><td class="lz-muted" style="padding-top:24px;font-size:13px;line-height:1.6;color:#586463">
          Or paste this link into your browser:<br><a href="${link}" style="color:#33403f;word-break:break-all">${link}</a>
        </td></tr>
        <tr><td class="lz-muted" style="padding-top:24px;font-size:13px;line-height:1.6;color:#586463">${escape(footer)}</td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
  const text = `${heading}\n\n${body}\n\n${action}: ${url}\n\n${footer}`;
  return { html, text };
}

export const verifyEmail = (name: string, url: string) => ({
  subject: "Confirm your email for Listzero",
  ...layout({
    heading: `Welcome${name ? `, ${name}` : ""}`,
    body: "Confirm this email address to finish making your Listzero account. The link works for 1 hour.",
    action: "Confirm email",
    url,
    footer: "If you did not make a Listzero account, ignore this email and nothing will happen.",
  }),
});

export const resetPassword = (name: string, url: string) => ({
  subject: "Reset your Listzero password",
  ...layout({
    heading: "Choose a new password",
    body: `Hi${name ? ` ${name}` : ""}, someone asked to reset the password for this Listzero account. The link works for 1 hour and only once.`,
    action: "Choose a new password",
    url,
    footer: "If that was not you, ignore this email. Your password stays the same.",
  }),
});

/** Someone signed up with an address that already has an account, confirmed or not. */
export const signedUpAgain = (url: string) => ({
  subject: "You already have a Listzero account",
  ...layout({
    heading: "You already have an account",
    body: "Someone just signed up for Listzero with this email address, and it already has an account. If it was you, sign in with your password, or choose a new one here. The link works for 1 hour and only once.",
    action: "Choose a new password",
    url,
    footer: "If that was not you, ignore this email. Nothing has changed.",
  }),
});

/** To the address in use now: the change only goes ahead once its owner says so. */
export const confirmEmailChange = (name: string, newEmail: string, url: string) => ({
  subject: "Confirm changing your Listzero email",
  ...layout({
    heading: "Change your email?",
    body: `Hi${name ? ` ${name}` : ""}, someone asked to change the email of this Listzero account to ${newEmail}. If it was you, confirm here and we will send a link to the new address. The link works for 1 hour.`,
    action: "Yes, change it",
    url,
    footer: "If you did not ask for this, ignore this email: nothing changes. It is a good moment to change your password.",
  }),
});

/** To the new address, once the old one has confirmed. */
export const verifyNewEmail = (name: string, url: string) => ({
  subject: "Confirm your new email for Listzero",
  ...layout({
    heading: `Confirm your new email${name ? `, ${name}` : ""}`,
    body: "Confirm this address to finish moving your Listzero account to it. Until then you sign in with your old one. The link works for 1 hour.",
    action: "Confirm new email",
    url,
    footer: "If you did not ask for this, ignore this email and nothing will happen.",
  }),
});

export const deleteAccount = (name: string, url: string) => ({
  subject: "Confirm deleting your Listzero account",
  ...layout({
    heading: "Delete your account?",
    body: `Hi${name ? ` ${name}` : ""}, this deletes your Listzero account and the tasks stored with it. Tasks already on your devices stay there. It cannot be undone.`,
    action: "Delete my account",
    url,
    footer: "If you did not ask for this, ignore this email and change your password.",
  }),
});

export const shareInvite = (from: string, listName: string, url: string) => ({
  subject: `${from || "Someone"} shared "${listName}" with you on Listzero`,
  ...layout({
    heading: `"${listName}" is shared with you`,
    body: `${from || "Someone"} added you to the list "${listName}" on Listzero. Sign in with this email address to see it under Shared with me.`,
    action: "Open the list",
    url,
    footer: "If you weren't expecting this, you can ignore this email. Nobody can see your own tasks.",
  }),
});
