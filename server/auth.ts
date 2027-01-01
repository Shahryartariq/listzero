/**
 * Sign-in for Listzero, built on Better Auth with the same choices as Authforge:
 * email (or username) and password, Google, required email verification, password reset,
 * two-factor codes, passkeys, an admin role, leaked-password checks and rate limits.
 */
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { admin, haveIBeenPwned, lastLoginMethod, twoFactor, username } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements } from "better-auth/plugins/admin/access";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { eq } from "drizzle-orm";
import { confirmEmailChange, deleteAccount, resetPassword, signedUpAgain, verifyEmail, verifyNewEmail, type Mailer } from "./email";
import type { ServerConfig } from "./env";
import { clip } from "../src/lib/text";
import * as schema from "./schema";
import { checkRole, roleFor, signInMethodOf } from "./admin";
import { deleteOwnedLists } from "./shared";

export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

const ONE_HOUR = 60 * 60;
const ONE_DAY = 24 * ONE_HOUR;
const APP_NAME = "Listzero";

/** Usernames: 3 to 30 letters, numbers, dots, dashes or underscores. Stored in lower case. */
export const USERNAME_PATTERN = /^[a-z0-9](?:[a-z0-9._-]{1,28})[a-z0-9]$/i;

// What an admin may do. Deliberately less than Better Auth's default: no impersonation (an admin
// "signed in as" someone would sync their own device's tasks into that person's account), and no
// setting another person's password or email.
const access = createAccessControl(defaultStatements);
const roles = {
  // No "set-role" and no "create": admins come from ADMIN_EMAILS only (server/admin.ts).
  admin: access.newRole({ user: ["list", "get", "ban", "delete"], session: ["list", "revoke", "delete"] }),
  user: access.newRole({ user: [], session: [] }),
};

/** What a Better Auth email link is for ("change-email-verification"…), read from its token. */
function requestTypeOf(token: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as {
      requestType?: unknown;
    };
    return typeof payload.requestType === "string" ? payload.requestType : null;
  } catch {
    return null;
  }
}

/** Names go into emails and to everyone in a shared list: one line, no longer than the app lets you type. */
export const MAX_PERSON_NAME = 80;
const tidyName = (name: unknown) => (typeof name === "string" ? clip(name.replace(/\s+/g, " ").trim(), MAX_PERSON_NAME).trim() : "");

/** Where a reset link asked for by a repeated sign-up lands: the same page, marked so the email can say why. */
const AFTER_SIGN_UP = "/reset-password?from=sign-up";

export interface AuthDeps {
  db: Database;
  config: ServerConfig;
  mailer: Mailer;
  /** Keeps the server alive until a promise settles (sending an email after the reply has gone out). */
  background?: (promise: Promise<unknown>) => void;
}

export function createAuth({ db, config, mailer, background }: AuthDeps) {
  const auth = betterAuth({
    appName: APP_NAME,
    baseURL: config.baseURL,
    secret: config.secret,
    trustedOrigins: config.trustedOrigins,
    database: drizzleAdapter(db, { provider: "pg", schema }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: config.verificationRequired,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: ONE_HOUR,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        const again = new URL(url).searchParams.get("callbackURL") === AFTER_SIGN_UP;
        await mailer({ to: user.email, ...(again ? signedUpAgain(url) : resetPassword(user.name, url)) });
      },
      // The browser is told the same as for a new address, so nobody can find out who has an account.
      // The owner gets a way in by email instead. It is a link to choose a password, never one that
      // only confirms the account: someone else may have made it, with a password of theirs.
      onExistingUserSignUp: async ({ user }) => {
        await auth.api.requestPasswordReset({ body: { email: user.email, redirectTo: AFTER_SIGN_UP } });
      },
      // The link in the email proves the address is theirs, as confirming it would.
      onPasswordReset: async ({ user }) => {
        if (user.emailVerified) return;
        await db.update(schema.user).set({ emailVerified: true, updatedAt: new Date() }).where(eq(schema.user.id, user.id));
        await checkRole(db, user.id, config.adminEmails, config.verificationRequired);
      },
    },
    emailVerification: {
      sendOnSignUp: config.verificationRequired,
      // Someone who tries to sign in before confirming gets a fresh link.
      sendOnSignIn: config.verificationRequired,
      autoSignInAfterVerification: true,
      expiresIn: ONE_HOUR,
      sendVerificationEmail: async ({ user, url, token }) => {
        // The same link confirms a new account and, after a change of email, the new address.
        const change = requestTypeOf(token) === "change-email-verification";
        await mailer({ to: user.email, ...(change ? verifyNewEmail(user.name, url) : verifyEmail(user.name, url)) });
      },
    },
    socialProviders: config.google
      ? { google: { ...config.google, prompt: "select_account" as const } }
      : {},
    account: {
      accountLinking: {
        enabled: true,
        // Google has checked the address, so an account with the same email is linked, not duplicated.
        trustedProviders: ["google"],
      },
    },
    user: {
      // A new email is confirmed twice: the old address approves, then the new one confirms. Without
      // email (a local copy without mail), there is no way to confirm, so no change.
      changeEmail: config.emailDelivery
        ? {
            enabled: true,
            sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
              await mailer({ to: user.email, ...confirmEmailChange(user.name, newEmail, url) });
            },
          }
        : { enabled: false },
      deleteUser: {
        enabled: true,
        // Confirmed by email when email works; otherwise the password (or a fresh sign-in) is the confirmation.
        ...(config.emailDelivery
          ? {
              sendDeleteAccountVerification: async ({ user, url }: { user: { email: string; name: string }; url: string }) => {
                await mailer({ to: user.email, ...deleteAccount(user.name, url) });
              },
            }
          : {}),
      },
    },
    session: {
      expiresIn: 30 * ONE_DAY,
      updateAge: ONE_DAY,
      // No cookie cache: every request checks the session in the database, so signing out
      // elsewhere, a password change or a ban takes effect at once.
      cookieCache: { enabled: false },
      additionalFields: {
        signInMethod: { type: "string", required: false, input: false },
      },
    },
    rateLimit: {
      enabled: config.production,
      // Stored in the database, because each serverless instance has its own memory.
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/sign-in/username": { window: 60, max: 5 },
        "/sign-up/email": { window: 60, max: 3 },
        "/request-password-reset": { window: 5 * 60, max: 3 },
        "/send-verification-email": { window: 5 * 60, max: 3 },
        // These send an email too.
        "/change-email": { window: 5 * 60, max: 3 },
        "/delete-user": { window: 5 * 60, max: 3 },
        "/two-factor/*": { window: 60, max: 5 },
        "/passkey/*": { window: 60, max: 10 },
      },
    },
    databaseHooks: {
      user: {
        create: {
          // ADMIN_EMAILS decides, whatever role a request asked for.
          before: async (user) => ({
            data: { ...user, name: tidyName(user.name), role: roleFor(user, config.adminEmails, config.verificationRequired) },
          }),
        },
        update: {
          // Roles come from ADMIN_EMAILS only (server/admin.ts), so no update through Better Auth
          // may change one: "Make admin" and its API are refused.
          before: async (data) => {
            if ("role" in data) return false;
            if ("name" in data) return { data: { ...data, name: tidyName(data.name) } };
          },
          // A changed email can make someone an admin, or stop them being one.
          after: async (user) => {
            await checkRole(db, user.id, config.adminEmails, config.verificationRequired);
          },
        },
        // Runs when people delete their own account and when an admin deletes one.
        delete: {
          before: async (user) => {
            await deleteOwnedLists(db, user.id);
          },
        },
      },
      session: {
        create: {
          // Remember how each session started: admin tools need Google when it is on.
          before: async (session, context) => ({
            data: { ...session, signInMethod: signInMethodOf(context?.path) },
          }),
          // Each sign-in brings that person's role in line with ADMIN_EMAILS.
          after: async (session) => {
            await checkRole(db, session.userId, config.adminEmails, config.verificationRequired);
          },
        },
      },
    },
    advanced: {
      useSecureCookies: config.baseURL.startsWith("https://"),
      database: { generateId: "uuid" },
      ...(background ? { backgroundTasks: { handler: background } } : {}),
    },
    telemetry: { enabled: false },
    plugins: [
      username({
        minUsernameLength: 3,
        maxUsernameLength: 30,
        usernameValidator: (name) => USERNAME_PATTERN.test(name),
      }),
      twoFactor({ issuer: APP_NAME, backupCodeOptions: { amount: 10, length: 10 } }),
      passkey({
        rpID: new URL(config.baseURL).hostname,
        rpName: APP_NAME,
        origin: config.baseURL,
        // A fingerprint, a face or a PIN every time: holding the device alone is not enough.
        authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
      }),
      admin({ defaultRole: "user", adminRoles: ["admin"], ac: access, roles }),
      // Kept on the account too, so the admin panel can say how someone last signed in.
      lastLoginMethod({ storeInDatabase: true }),
      ...(config.pwnedPasswordCheck
        ? [
            haveIBeenPwned({
              customPasswordCompromisedMessage:
                "This password has appeared in a data breach. Please choose a different one.",
            }),
          ]
        : []),
    ],
  });
  return auth;
}

export type Auth = ReturnType<typeof createAuth>;
