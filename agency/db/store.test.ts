// @vitest-environment node
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { testStore } from "../src/testing";
import { clean, type Store } from "./store";

let client: PGlite;
let store: Store;

beforeAll(async () => {
  ({ client, store } = await testStore());
  await store.event({ kind: "runner", text: "The runner started." });
});

const as = async (role: string, sql: string) => {
  await client.exec(`set role ${role}`);
  try {
    await client.query(sql);
    return "allowed";
  } catch (error) {
    return (error as Error).message;
  } finally {
    await client.exec("reset role");
  }
};

describe("who may do what in the database", () => {
  it("the dashboard reads, and adds commands and nothing else", async () => {
    expect(await as("agency_web", "select * from event")).toBe("allowed");
    expect(await as("agency_web", "insert into command (kind) values ('pause')")).toBe("allowed");
    expect(await as("agency_web", "insert into command (kind, handled_at) values ('pause', now())")).toMatch(/permission denied/);
    expect(await as("agency_web", "update command set handled_at = now()")).toMatch(/permission denied/);
    expect(await as("agency_web", "update approval set status = 'approved'")).toMatch(/permission denied/);
    expect(await as("agency_web", "insert into event (kind, text) values ('you', 'x')")).toMatch(/permission denied/);
  });

  it("the runner can't add a command, so it can't approve its own work", async () => {
    expect(await as("agency_runner", "insert into command (kind) values ('approve')")).toMatch(/permission denied/);
    expect(await as("agency_runner", "update command set kind = 'approve'")).toMatch(/permission denied/);
    expect(await as("agency_runner", "update command set handled_at = now()")).toBe("allowed");
  });

  it("nobody can change or delete what happened, the database's owner included", async () => {
    for (const role of ["agency_web", "agency_runner"]) expect(await as(role, "delete from event")).toMatch(/permission denied/);
    for (const sql of ["update event set text = 'x'", "delete from event", "truncate event"]) await expect(client.query(sql)).rejects.toThrow("events can only be added");
  });
});

it("takes keys and database addresses out of what it keeps", async () => {
  expect(clean("x sk-ant-api03-abc_DEF-1 y postgresql://u:p@host/db?x=1 z")).toBe("x [key removed] y [database address removed] z");
});
