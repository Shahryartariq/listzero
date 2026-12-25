/**
 * Database tables.
 *
 * The first block is what Better Auth needs (users, sessions, sign-in methods, two-factor,
 * passkeys, rate limits); property names must stay as they are because Better Auth looks them up
 * by name. The second block is Listzero's own: each signed-in person's tasks and lists.
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

const id = () =>
  uuid("id")
    .default(sql`gen_random_uuid()`)
    .primaryKey();

export const user = pgTable("user", {
  id: id(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text("image"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at")
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
  // username plugin
  username: text("username").unique(),
  displayUsername: text("display_username"),
  // two-factor plugin
  twoFactorEnabled: boolean("two_factor_enabled").default(false),
  // admin plugin
  role: text("role"),
  banned: boolean("banned").default(false),
  banReason: text("ban_reason"),
  banExpires: timestamp("ban_expires"),
  // last-login-method plugin: "email", "username", "google" or "passkey", shown to admins
  lastLoginMethod: text("last_login_method"),
});

export const session = pgTable(
  "session",
  {
    id: id(),
    expiresAt: timestamp("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .$onUpdate(() => new Date())
      .notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    // How this session was started: "google", "passkey", "password" or "other" (see server/admin.ts).
    // Admin tools need "google" when Google sign-in is on.
    signInMethod: text("sign_in_method"),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    impersonatedBy: text("impersonated_by"),
  },
  (table) => [index("session_user_id_idx").on(table.userId)],
);

export const account = pgTable(
  "account",
  {
    id: id(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at"),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("account_user_id_idx").on(table.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: id(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)],
);

export const twoFactor = pgTable(
  "two_factor",
  {
    id: id(),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    verified: boolean("verified").default(true),
    failedVerificationCount: integer("failed_verification_count").default(0),
    lockedUntil: timestamp("locked_until"),
  },
  (table) => [index("two_factor_secret_idx").on(table.secret), index("two_factor_user_id_idx").on(table.userId)],
);

export const passkey = pgTable(
  "passkey",
  {
    id: id(),
    name: text("name"),
    publicKey: text("public_key").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    credentialID: text("credential_id").notNull(),
    counter: integer("counter").notNull(),
    deviceType: text("device_type").notNull(),
    backedUp: boolean("backed_up").notNull(),
    transports: text("transports"),
    createdAt: timestamp("created_at"),
    aaguid: text("aaguid"),
  },
  (table) => [index("passkey_user_id_idx").on(table.userId), index("passkey_credential_id_idx").on(table.credentialID)],
);

export const rateLimit = pgTable("rate_limit", {
  id: id(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

// ---------------------------------------------------------------- Listzero's own

/**
 * One row per signed-in person: the number of the last change made to their data.
 * Locking this row is what makes two devices syncing at once take turns.
 */
export const syncState = pgTable("sync_state", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  rev: bigint("rev", { mode: "number" }).notNull().default(0),
});

/**
 * A task or a list. `data` is the item as the app stores it; a deleted item keeps its row with
 * `deleted` set, so other devices learn that it is gone. `rev` is the change number it was last
 * written at: a device asks for everything after the number it last saw.
 */
export const syncItem = pgTable(
  "sync_item",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    itemId: text("item_id").notNull(),
    data: jsonb("data"),
    deleted: boolean("deleted").notNull().default(false),
    rev: bigint("rev", { mode: "number" }).notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.kind, table.itemId] }),
    index("sync_item_user_rev_idx").on(table.userId, table.rev),
  ],
);

// ---------------------------------------------------------------- Shared lists

/**
 * A list shared between people. It lives apart from everyone's own tasks: its tasks are stored once,
 * here, and every member's app syncs them with this list's own change counter (`rev`).
 * `access` is "restricted" (only people added) or "link" (anyone signed in with the link joins, with
 * `linkRole`). Making a new link changes `linkToken`, so the old link stops working.
 */
export const sharedList = pgTable("shared_list", {
  id: id(),
  name: text("name").notNull(),
  color: text("color").notNull(),
  access: text("access").notNull().default("restricted"),
  linkRole: text("link_role").notNull().default("edit"),
  linkToken: text("link_token").notNull().unique(),
  rev: bigint("rev", { mode: "number" }).notNull().default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/** Who is in a shared list, as "owner" (exactly one), "edit" or "view". */
export const sharedMember = pgTable(
  "shared_member",
  {
    listId: uuid("list_id")
      .notNull()
      .references(() => sharedList.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    joinedAt: timestamp("joined_at").defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.listId, table.userId] }), index("shared_member_user_idx").on(table.userId)],
);

/** Someone invited by email who hasn't answered yet, with an account or not. Accepting makes them a member; declining removes this. */
export const sharedInvite = pgTable(
  "shared_invite",
  {
    listId: uuid("list_id")
      .notNull()
      .references(() => sharedList.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.listId, table.email] }), index("shared_invite_email_idx").on(table.email)],
);

/** A task in a shared list. A deleted one keeps its row, marked, so every member's app learns it is gone. */
export const sharedItem = pgTable(
  "shared_item",
  {
    listId: uuid("list_id")
      .notNull()
      .references(() => sharedList.id, { onDelete: "cascade" }),
    itemId: text("item_id").notNull(),
    data: jsonb("data"),
    deleted: boolean("deleted").notNull().default(false),
    rev: bigint("rev", { mode: "number" }).notNull(),
    updatedBy: uuid("updated_by"),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.listId, table.itemId] }), index("shared_item_list_rev_idx").on(table.listId, table.rev)],
);

// ---------------------------------------------------------------- For admins

/**
 * When each signed-in device last talked to the server (any sync), so admins can see who is online
 * now. One row per session, gone when the session is; written at most every 30 seconds.
 */
export const activity = pgTable(
  "activity",
  {
    sessionId: uuid("session_id")
      .primaryKey()
      .references(() => session.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    seenAt: timestamp("seen_at").notNull(),
  },
  (table) => [index("activity_user_id_idx").on(table.userId), index("activity_seen_at_idx").on(table.seenAt)],
);

// ---------------------------------------------------------------- Reminders

/**
 * Where to send a signed-in person's reminders when Listzero is closed: one row per device that
 * turned them on (a Web Push subscription), with that device's time zone and how many minutes
 * before a task's time it wants them.
 */
export const pushSubscription = pgTable(
  "push_subscription",
  {
    endpoint: text("endpoint").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // The session that asked: reminders stop when it ends (signed out anywhere, expired, revoked).
    // Empty only for devices that subscribed before 1.1; they get one the next time they open the app.
    sessionId: uuid("session_id").references(() => session.id, { onDelete: "cascade" }),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    timeZone: text("time_zone").notNull(),
    beforeMinutes: integer("before_minutes").notNull().default(0),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("push_subscription_user_id_idx").on(table.userId), index("push_subscription_session_id_idx").on(table.sessionId)],
);

/**
 * Reminders already sent, so the clock calling every minute sends each one once to each device.
 * `occurrence` is the task's day and time and a mark for the device ("2026-12-08T17:30 9e107d…"): a
 * task moved to a new time gets a new reminder.
 * Rows older than a few days are cleared as it goes.
 */
export const reminderSent = pgTable(
  "reminder_sent",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    taskId: text("task_id").notNull(),
    occurrence: text("occurrence").notNull(),
    sentAt: timestamp("sent_at").defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.taskId, table.occurrence] })],
);
