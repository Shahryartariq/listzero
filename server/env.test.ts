// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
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

  it("gives the support address only when it is one", () => {
    const support = (SUPPORT_EMAIL: string) => publicConfig(readConfig({ ...env, SUPPORT_EMAIL }).config).support;
    expect(support(" support_app@mail.x.test ")).toBe("support_app@mail.x.test");
    for (const wrong of ["", "support", "a@b", "a@x.test, b@x.test", "a@x.test?bcc=b@x.test", "Help <a@x.test>"]) expect(support(wrong), wrong).toBeNull();
  });

  it("warns when the email service signs in with a word and no sender is set", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const service = { ...env, SMTP_USER: "resend", SMTP_PASSWORD: "x" };
    expect(readConfig({ ...service, EMAIL_FROM: "Listzero <noreply@x.test>" }).config?.emailFrom).toBe("Listzero <noreply@x.test>");
    expect(warn).not.toHaveBeenCalled();
    readConfig(service);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("EMAIL_FROM"));
    warn.mockRestore();
  });

  it("never includes a secret", () => {
    const told = JSON.stringify(publicConfig(readConfig({ ...env, GOOGLE_CLIENT_ID: "g-id", GOOGLE_CLIENT_SECRET: "g-secret" }).config));
    expect(told).toContain('"google":true');
    for (const secret of ["postgres", "ssss", "g-id", "g-secret"]) expect(told).not.toContain(secret);
  });
});
