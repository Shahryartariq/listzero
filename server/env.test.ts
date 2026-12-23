// @vitest-environment node
import { describe, expect, it } from "vitest";
import { publicConfig, readConfig, verifiedTls } from "./env";

describe("verifiedTls", () => {
  it("turns Neon's sslmode=require into an explicit certificate check", () => {
    expect(verifiedTls("postgresql://u:p@ep-x.eu-central-1.aws.neon.tech/neondb?sslmode=require")).toBe(
      "postgresql://u:p@ep-x.eu-central-1.aws.neon.tech/neondb?sslmode=verify-full",
    );
    expect(verifiedTls("postgres://h/db?sslmode=require&channel_binding=require")).toBe(
      "postgres://h/db?sslmode=verify-full&channel_binding=require",
    );
    expect(verifiedTls("postgres://h/db?connect_timeout=5&sslmode=prefer")).toBe("postgres://h/db?connect_timeout=5&sslmode=verify-full");
  });

  it("leaves addresses without a weaker mode alone", () => {
    for (const url of ["postgres://h/db", "postgres://h/db?sslmode=verify-full", "postgres://h/db?sslmode=disable"]) {
      expect(verifiedTls(url)).toBe(url);
    }
  });
});

describe("what the browser and the build are told about accounts", () => {
  const env = { DATABASE_URL: "postgres://h/db", BETTER_AUTH_SECRET: "s".repeat(32), BETTER_AUTH_URL: "https://x.test" };

  it("says accounts are on only when the server could run them", () => {
    expect(publicConfig(readConfig(env).config)).toMatchObject({ accounts: true, google: false, push: null });
    for (const key of Object.keys(env)) {
      expect(publicConfig(readConfig({ ...env, [key]: "" }).config).accounts, key).toBe(false);
    }
  });

  it("never includes a secret", () => {
    const told = JSON.stringify(publicConfig(readConfig({ ...env, GOOGLE_CLIENT_ID: "g-id", GOOGLE_CLIENT_SECRET: "g-secret" }).config));
    expect(told).toContain('"google":true');
    for (const secret of ["postgres", "ssss", "g-id", "g-secret"]) expect(told).not.toContain(secret);
  });
});
