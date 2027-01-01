/**
 * Server settings, read once from environment variables.
 *
 * Accounts are optional. With no database or no secret the app runs exactly as it did before
 * accounts existed: local only, no sign-in. `readConfig` then returns `null` plus the reasons,
 * so a half-configured deployment says what is missing instead of failing in odd ways.
 */

export interface ServerConfig {
  production: boolean;
  /** The address people use, e.g. https://listzero.vercel.app. Cookies, links in emails and passkeys depend on it. */
  baseURL: string;
  trustedOrigins: string[];
  secret: string;
  databaseUrl: string;
  google: { clientId: string; clientSecret: string } | null;
  smtp: { host: string; port: number; user: string; password: string } | null;
  emailFrom: string;
  /** Where people can write for help. Shown on the site, and replies to the app's emails go there. null: nowhere. */
  supportEmail: string | null;
  /** Emails that become admins when they sign up with a proven address. */
  adminEmails: string[];
  pwnedPasswordCheck: boolean;
  /** True when some way of delivering email exists (SMTP, or a test outbox). */
  emailDelivery: boolean;
  /** New accounts must click a link in an email before they can sign in. Needs email delivery. */
  verificationRequired: boolean;
  /** Keys for sending reminders to a closed app (Web Push, "VAPID"). null: reminders only while open. */
  push: { publicKey: string; privateKey: string; subject: string } | null;
  /** What the outside clock (cron-job.org) sends to /api/reminders/run. null: nobody can run it. */
  cronSecret: string | null;
  /** Mission Control (/manager): its own database and the one account that may open it. null: it doesn't exist here. */
  manager: { databaseUrl: string; ownerEmail: string } | null;
}

type Env = Record<string, string | undefined>;

const value = (env: Env, key: string): string | undefined => {
  const v = env[key]?.trim();
  return v ? v : undefined;
};

const origin = (url: string): string | null => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.origin : null;
  } catch {
    return null;
  }
};

/** One plain email address, or null: it ends up in a link and in an email header. */
const address = (text: string | undefined): string | null => (text && /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(text) ? text : null);

/** Where this deployment is reached. Vercel tells us; BETTER_AUTH_URL overrides it. */
function addresses(env: Env): string[] {
  const hosts = [
    value(env, "BETTER_AUTH_URL"),
    env.VERCEL_ENV === "production" && value(env, "VERCEL_PROJECT_PRODUCTION_URL")
      ? `https://${value(env, "VERCEL_PROJECT_PRODUCTION_URL")}`
      : undefined,
    value(env, "VERCEL_BRANCH_URL") ? `https://${value(env, "VERCEL_BRANCH_URL")}` : undefined,
    value(env, "VERCEL_URL") ? `https://${value(env, "VERCEL_URL")}` : undefined,
  ];
  const found = hosts.map((h) => (h ? origin(h) : null)).filter((h): h is string => h !== null);
  return [...new Set(found)];
}

export interface ConfigResult {
  config: ServerConfig | null;
  /** Why accounts are off, in words a person can act on. Empty when they are on. */
  missing: string[];
}

export function readConfig(env: Env, options: { emailOutbox?: boolean } = {}): ConfigResult {
  const missing: string[] = [];
  const production = env.NODE_ENV === "production" || env.VERCEL_ENV === "production" || env.VERCEL_ENV === "preview";

  const databaseUrl = value(env, "DATABASE_URL");
  if (!databaseUrl) missing.push("DATABASE_URL is not set");

  const secret = value(env, "BETTER_AUTH_SECRET");
  if (!secret) missing.push("BETTER_AUTH_SECRET is not set");
  else if (secret.length < 32) missing.push("BETTER_AUTH_SECRET must be at least 32 characters");

  const [baseURL, ...others] = addresses(env);
  if (!baseURL) missing.push("BETTER_AUTH_URL is not set (the address of the site)");

  if (missing.length > 0 || !databaseUrl || !secret || !baseURL) return { config: null, missing };

  const googleId = value(env, "GOOGLE_CLIENT_ID");
  const googleSecret = value(env, "GOOGLE_CLIENT_SECRET");

  const smtpUser = value(env, "SMTP_USER");
  const smtpPassword = value(env, "SMTP_PASSWORD");
  const smtp =
    smtpUser && smtpPassword
      ? {
          host: value(env, "SMTP_HOST") ?? "smtp.gmail.com",
          port: Number(value(env, "SMTP_PORT") ?? 465),
          user: smtpUser,
          // Gmail shows app passwords in groups of four with spaces; the spaces are not part of it.
          password: smtpPassword.replace(/\s+/g, ""),
        }
      : null;

  const emailFrom = value(env, "EMAIL_FROM");
  // Gmail signs in with an address. Other services (Resend) sign in with a word, which can't be a sender.
  if (smtp && !emailFrom && !smtp.user.includes("@")) {
    console.warn("[api] email: SMTP_USER is not an address, so EMAIL_FROM must say who emails come from; until then they will be refused");
  }

  // Outside production, emails are kept in memory or printed, so every flow can be tried.
  const emailDelivery = smtp !== null || options.emailOutbox === true || !production;

  return {
    missing,
    config: {
      production,
      baseURL,
      trustedOrigins: [baseURL, ...others],
      secret,
      databaseUrl,
      google: googleId && googleSecret ? { clientId: googleId, clientSecret: googleSecret } : null,
      smtp,
      emailFrom: emailFrom ?? (smtpUser ? `Listzero <${smtpUser}>` : "Listzero <no-reply@localhost>"),
      supportEmail: address(value(env, "SUPPORT_EMAIL")),
      adminEmails: (value(env, "ADMIN_EMAILS") ?? "")
        .split(",")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean),
      pwnedPasswordCheck: value(env, "PWNED_PASSWORD_CHECK") !== "false",
      emailDelivery,
      verificationRequired: emailDelivery && value(env, "REQUIRE_EMAIL_VERIFICATION") !== "false",
      push: pushKeys(env, baseURL),
      cronSecret: (value(env, "CRON_SECRET")?.length ?? 0) >= 32 ? (value(env, "CRON_SECRET") ?? null) : null,
      manager: managerSettings(env, databaseUrl),
    },
  };
}

/** What the browser needs to know before it shows any sign-in button. */
export interface PublicConfig {
  accounts: boolean;
  google: boolean;
  /** New accounts must confirm their email before signing in. */
  emailVerification: boolean;
  /** Password reset and "delete by email" need a way to send mail. */
  email: boolean;
  /** The public key devices subscribe with, when reminders can reach a closed app. */
  push: string | null;
  /** Where people can write for help, when this copy has such an address. */
  support: string | null;
}

/** What a server with these settings offers. The build asks too, to write pages that say what is true (src/pages.tsx). */
export function publicConfig(config: ServerConfig | null): PublicConfig {
  return {
    accounts: config !== null,
    google: Boolean(config?.google),
    emailVerification: Boolean(config?.verificationRequired),
    email: Boolean(config?.emailDelivery),
    push: config?.push?.publicKey ?? null,
    support: config?.supportEmail ?? null,
  };
}

/** Both settings or nothing, and never the database that holds people's tasks. */
function managerSettings(env: Env, databaseUrl: string): ServerConfig["manager"] {
  const managerUrl = value(env, "MANAGER_DATABASE_URL");
  const ownerEmail = address(value(env, "MANAGER_OWNER_EMAIL"))?.toLowerCase();
  if (!managerUrl && !value(env, "MANAGER_OWNER_EMAIL")) return null;
  if (!managerUrl || !ownerEmail || managerUrl === databaseUrl) {
    console.warn("[api] manager: off. It needs MANAGER_DATABASE_URL (a separate database) and MANAGER_OWNER_EMAIL (one address)");
    return null;
  }
  return { databaseUrl: managerUrl, ownerEmail };
}

/**
 * The key pair reminders are sent with, made once with `npx web-push generate-vapid-keys`. Both
 * halves are URL-safe base64: the public key is 65 bytes, the private one 32.
 */
function pushKeys(env: Env, baseURL: string): ServerConfig["push"] {
  const publicKey = value(env, "VAPID_PUBLIC_KEY");
  const privateKey = value(env, "VAPID_PRIVATE_KEY");
  if (!publicKey || !privateKey) return null;
  if (!/^[A-Za-z0-9_-]{86,88}$/.test(publicKey) || !/^[A-Za-z0-9_-]{42,44}$/.test(privateKey)) {
    console.warn("[api] reminders: VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY does not look like a key; reminders only while open");
    return null;
  }
  // Push services want a way to reach whoever sends: a mailto: or the site's https address.
  const subject = value(env, "VAPID_SUBJECT") ?? (baseURL.startsWith("https://") ? baseURL : "mailto:no-reply@localhost");
  return { publicKey, privateKey, subject };
}

/**
 * Whether a new user should get the admin role from ADMIN_EMAILS.
 * Only when the address is proven: verification is required before anyone can sign in, or the
 * provider (Google) already verified it. Otherwise anyone could sign up with the admin's address.
 */
export function isListedAdmin(
  user: { email: string; emailVerified: boolean },
  adminEmails: string[],
  verificationRequired: boolean,
): boolean {
  const proven = verificationRequired || user.emailVerified;
  return proven && adminEmails.includes(user.email.trim().toLowerCase());
}

/**
 * Asks Postgres to check the server's certificate, in so many words. Neon's addresses say
 * `sslmode=require`, which node-postgres treats as `verify-full` today (with a warning) but will
 * treat as "encrypt without checking" in its next major version. Spelling it out keeps the check.
 */
export function verifiedTls(databaseUrl: string): string {
  return databaseUrl.replace(/([?&]sslmode=)(?:prefer|require|verify-ca)(?=&|$)/i, "$1verify-full");
}
