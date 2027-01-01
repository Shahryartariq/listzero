// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createHub } from "./hub";
import { createSite } from "./site";
import type { Parcel } from "./workspace";

const PARCEL: Parcel = {
  tree: "approved-tree",
  parent: "base",
  message: "Keep midnight tasks\n",
  author: { name: "B", email: "b@agency.invalid", date: "2027-01-01T00:00:00Z" },
  files: [
    { path: "src/a.ts", mode: "100644", bytes: Buffer.from("new") },
    { path: "src/old.ts", mode: "100644", bytes: null },
  ],
};

/** A pretend GitHub: what it answers to each request, and what it was sent. */
function pretend(answers: Record<string, unknown>) {
  const sent: { to: string; body: unknown; auth: string | null }[] = [];
  const go = async (url: string | URL | Request, init?: RequestInit) => {
    const to = `${init?.method} ${String(url).replace("https://api.github.com/repos/me/app", "")}`;
    sent.push({ to, body: init?.body ? JSON.parse(String(init.body)) : undefined, auth: new Headers(init?.headers).get("authorization") });
    const key = Object.keys(answers).find((k) => to.startsWith(k));
    const answer = key ? answers[key] : undefined;
    if (answer === undefined) return Response.json({ message: "Not Found" }, { status: 404 });
    return answer instanceof Response ? answer : Response.json(answer);
  };
  return { sent, hub: createHub({ repo: "me/app", token: "secret", fetch: go as typeof fetch }) };
}

describe("sending an approved change", () => {
  const github = { "POST /git/blobs": { sha: "blob" }, "GET /git/commits/base": { tree: { sha: "old-tree" } }, "POST /git/commits": { sha: "made" }, "POST /git/refs": {} };

  it("sends each file, and a deletion as a deletion", async () => {
    const { hub, sent } = pretend({ ...github, "POST /git/trees": { sha: "approved-tree" } });
    expect(await hub.send("agency/x", PARCEL)).toBe("made");
    expect(sent.find((s) => s.to === "POST /git/trees")!.body).toEqual({
      base_tree: "old-tree",
      tree: [
        { path: "src/a.ts", mode: "100644", type: "blob", sha: "blob" },
        { path: "src/old.ts", mode: "100644", type: "blob", sha: null },
      ],
    });
    expect(sent.at(-1)!.body).toEqual({ ref: "refs/heads/agency/x", sha: "made" });
  });

  it("stops when GitHub ends up with anything else", async () => {
    const { hub, sent } = pretend({ ...github, "POST /git/trees": { sha: "another-tree" } });
    await expect(hub.send("agency/x", PARCEL)).rejects.toThrow("not what was approved");
    expect(sent.some((s) => s.to.startsWith("POST /git/refs"))).toBe(false);
  });

  it("knows a commit by its files and what it was built on", async () => {
    const same = (tree: string, parents: string[]) => pretend({ "GET /git/commits/head": { tree: { sha: tree }, parents: parents.map((sha) => ({ sha })) } }).hub.same("head", PARCEL);
    expect(await same("approved-tree", ["base"])).toBe(true);
    expect(await same("another-tree", ["base"])).toBe(false);
    expect(await same("approved-tree", ["elsewhere"])).toBe(false);
  });

  it("merges only the commit it checked", async () => {
    const { hub, sent } = pretend({ "PUT /pulls/7/merge": { sha: "merged" } });
    expect(await hub.merge(7, "head")).toBe("merged");
    expect(sent[0]!.body).toMatchObject({ sha: "head" });
  });
});

describe("GitHub's checks", () => {
  const run = (name: string, status: string, conclusion: string | null) => ({ id: 1, name, status, conclusion, output: { title: null, summary: null } });
  it("waits for the required ones even before they exist, and sees any that failed", async () => {
    const { hub } = pretend({ "GET /commits/x/check-runs": { check_runs: [run("Browser tests", "in_progress", null), run("Scan the code", "completed", "success"), run("Something else", "completed", "timed_out")] } });
    const { waiting, failed } = await hub.checks("x");
    expect(waiting).toEqual(["Lint, types, unit tests, build", "Mission Control runner", "Browser tests"]);
    expect(failed.map((f) => f.name)).toEqual(["Something else"]);
  });
  it("tells a deployment that never started from one that failed", async () => {
    const host = (statuses: unknown[]) => pretend({ "GET /commits/x/status": { statuses } }).hub.deployed("x");
    expect(await host([])).toBeNull();
    expect(await host([{ context: "Vercel", state: "success" }])).toBe("success");
    expect(await host([{ context: "Vercel", state: "error" }])).toBe("failure");
  });
});

describe("looking at the live site", () => {
  const COMMIT = "a".repeat(40);
  const site = (pages: Record<string, Response | Error>) =>
    createSite("https://site.test", (async (url: string) => {
      const page = pages[new URL(url).pathname];
      if (page instanceof Error) throw page;
      return page?.clone() ?? new Response("", { status: 404 });
    }) as unknown as typeof fetch);
  const well = { "/": new Response('<div id="root">'), "/today": new Response('<div id="root">'), "/api/config": Response.json({}), "/version.json": Response.json({ commit: COMMIT }) };

  it("finds nothing wrong with a site that works, and reads its version", async () => {
    expect(await site(well).look()).toMatchObject({ commit: COMMIT, troubles: [] });
  });
  it("says in plain words what is wrong", async () => {
    const look = await site({ ...well, "/today": new Response("", { status: 500 }), "/api/config": new Error("away"), "/version.json": Response.json({ commit: null }) }).look();
    expect(look).toMatchObject({ commit: null, troubles: ["Today answers 500 instead of opening.", "The API doesn't answer."] });
  });
});
