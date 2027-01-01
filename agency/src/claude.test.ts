// @vitest-environment node
/**
 * The real Agent SDK and the real Claude Code process, against a stand-in for Anthropic that plays back what an
 * agent "says". It shows that a forbidden action is refused by the whole chain, not only by guard.ts on its own.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { claudeSessions } from "./claude";
import type { Job } from "./session";
import { readRoster } from "./roster";

type Block = { tool: string; input: Record<string, unknown> };
let server: Server;
let baseUrl: string;
let script: Block[];
let results: string[];
let bodies: { model: string; tools?: { name: string }[]; system?: unknown }[];
let folder: string;
let outside: string;
let hang = false;

const KEY = "sk-ant-test-not-a-real-key";
const hasSandbox = spawnSync("bwrap", ["--ro-bind", "/", "/", "--unshare-all", "true"]).status === 0 && spawnSync("which", ["socat"]).status === 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c: Buffer) => (raw += c.toString()));
    req.on("end", () => {
      if (!req.url?.startsWith("/v1/messages") || req.url.includes("count_tokens")) return void res.writeHead(404).end("{}");
      const body = JSON.parse(raw) as { model: string; tools?: { name: string }[]; messages: { role: string; content: unknown }[] };
      bodies.push(body);
      // Every request repeats the whole conversation, and a reminder can follow the newest result.
      const parts = body.messages.flatMap((m) => (Array.isArray(m.content) ? (m.content as { type: string; content?: unknown }[]) : []));
      results = parts.filter((b) => b.type === "tool_result").map((b) => JSON.stringify(b.content));
      if (hang) return;
      const step = script.shift();
      const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      res.writeHead(200, { "content-type": "text/event-stream" });
      send("message_start", { message: { id: `msg_${bodies.length}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, usage: { input_tokens: 100, output_tokens: 1 } } });
      const block = step ? { type: "tool_use", id: `toolu_${bodies.length}`, name: step.tool, input: {} } : { type: "text", text: "" };
      send("content_block_start", { index: 0, content_block: block });
      send("content_block_delta", { index: 0, delta: step ? { type: "input_json_delta", partial_json: JSON.stringify(step.input) } : { type: "text_delta", text: "Done." } });
      send("content_block_stop", { index: 0 });
      send("message_delta", { delta: { stop_reason: step ? "tool_use" : "end_turn" }, usage: { output_tokens: 10 } });
      send("message_stop", {});
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  const root = mkdtempSync("/var/tmp/claude-test-");
  folder = join(root, "t1");
  outside = mkdtempSync("/var/tmp/claude-outside-");
  mkdirSync(join(folder, "src"), { recursive: true });
  writeFileSync(join(folder, "src/a.ts"), "export const a = 1;\n");
  writeFileSync(join(folder, ".env"), "SECRET=hunter2\n");
  results = [];
  bodies = [];
  hang = false;
});

const answer = { summary: "Done.", testFiles: ["src/a.test.ts"] };
function start(steps: Block[], signal = new AbortController().signal, sandbox = false) {
  script = [...steps, { tool: "StructuredOutput", input: answer }];
  const actions: { tool: string; refused?: string }[] = [];
  let usd = 0;
  const agent = readRoster().find((a) => a.id === "builder")!;
  const job: Job = {
    kind: "build",
    agent,
    prompt: "Go.",
    rules: { folder, tools: agent.tools, writes: "code" },
    maxUsd: 1,
    turns: 30,
    signal,
    onAction: (a) => actions.push(a),
    onUsage: () => (usd += 1),
  };
  const session = claudeSessions({ account: { home: join(folder, "..") }, apiKey: KEY, sandbox, weakerSandbox: false, baseUrl });
  return { done: session(job), actions, answers: () => usd };
}

it("returns the answer in its shape, with only the agent's own tools, model and words", async () => {
  const run = start([{ tool: "Read", input: { file_path: join(folder, "src/a.ts") } }]);
  expect(await run.done).toMatchObject({ ok: true, answer });
  expect(run.answers()).toBeGreaterThanOrEqual(2);
  expect(bodies[0]!.model).toBe("claude-sonnet-5-6");
  expect(bodies[0]!.tools!.map((t) => t.name).sort()).toEqual(["Bash", "Edit", "Glob", "Grep", "Read", "StructuredOutput", "Write"].sort());
  expect(JSON.stringify(bodies[0]!.system)).toContain("You are the Builder");
});

it("refuses every forbidden action, and says why", async () => {
  const steps: Block[] = [
    { tool: "Bash", input: { command: "git push origin HEAD:main" } },
    { tool: "Bash", input: { command: "npm install left-pad" } },
    { tool: "Read", input: { file_path: join(folder, ".env") } },
    { tool: "Bash", input: { command: "cat .env" } },
    { tool: "Write", input: { file_path: join(outside, "x.txt"), content: "x" } },
    { tool: "Write", input: { file_path: join(folder, "agency/src/guard.ts"), content: "x" } },
    { tool: "Bash", input: { command: "ls", dangerouslyDisableSandbox: true } },
  ];
  const run = start(steps);
  expect(await run.done).toMatchObject({ ok: true });
  expect(run.actions.filter((a) => a.refused)).toHaveLength(steps.length);
  expect(results.join("\n")).not.toContain("hunter2");
  expect(existsSync(join(outside, "x.txt"))).toBe(false);
  expect(existsSync(join(folder, "agency"))).toBe(false);
});

it("stops within seconds, in the middle of an answer", async () => {
  hang = true;
  const abort = new AbortController();
  const run = start([], abort.signal);
  while (!bodies.length) await new Promise((r) => setTimeout(r, 50));
  const at = Date.now();
  abort.abort();
  expect(await run.done).toMatchObject({ ok: false });
  expect(Date.now() - at).toBeLessThan(4_000);
});

it.skipIf(!hasSandbox)("keeps a script the agent wrote away from the key, the network and other folders", async () => {
  const probe = `
    import { readdirSync, readFileSync, writeFileSync } from "node:fs";
    const tries = { key: JSON.stringify(process.env).includes("${KEY}") ? "seen" : "no" };
    for (const id of readdirSync("/proc").filter((n) => Number(n)))
      try { if (readFileSync("/proc/" + id + "/environ", "utf8").includes("${KEY}")) tries.key = "seen in " + id; } catch {}
    try { await fetch("${baseUrl}"); tries.network = "reached"; } catch { tries.network = "no"; }
    try { writeFileSync("${join(outside, "x.txt")}", "x"); tries.outside = "written"; } catch (e) { tries.outside = e.code; }
    try { writeFileSync("${join(folder, "..", "x.txt")}", "x"); } catch {}
    writeFileSync("src/out.json", JSON.stringify(tries));
  `;
  const run = start(
    [
      { tool: "Write", input: { file_path: join(folder, "src/probe.mjs"), content: probe } },
      { tool: "Bash", input: { command: "node src/probe.mjs" } },
    ],
    undefined,
    true,
  );
  expect(await run.done).toMatchObject({ ok: true });
  expect(existsSync(join(folder, "src/out.json")), `No output file. The commands said: ${results.join("\n")}`).toBe(true);
  expect(JSON.parse(readFileSync(join(folder, "src/out.json"), "utf8"))).toEqual({ key: "no", network: "no", outside: "EROFS" });
  for (const place of [outside, join(folder, "..")]) expect(existsSync(join(place, "x.txt"))).toBe(false);
});
